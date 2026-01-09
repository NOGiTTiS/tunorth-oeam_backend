import { Elysia, t } from "elysia"
import { PrismaClient } from "@prisma/client"
import { seededShuffle } from "../utils/shuffle"
import { getUser } from "../utils/guard"

const prisma = new PrismaClient()

export const takingController = new Elysia({ prefix: "/take" })

  // 1. เริ่มทำข้อสอบ (Start / Resume)
  .post(
    "/start",
    async ({ body, headers, set }) => {
      try {
        // 1. ตรวจสอบ Token เบื้องต้นเพื่อเอา ID
        const tokenUser = getUser(headers)

        // [FIX] 2. ดึงข้อมูล User ล่าสุดจาก Database
        // (เพื่อความชัวร์เรื่อง ClassRoom และป้องกันข้อมูลใน Token เก่า)
        const user = await prisma.user.findUnique({
          where: { id: tokenUser.userId },
        })

        if (!user) {
          set.status = 401
          return "User not found"
        }

        // [STRICT] ตรวจสอบสิทธิ์ว่าทำแทนคนอื่นไหม
        if (user.role === "STUDENT" && body.studentId !== user.id) {
          set.status = 403
          return "Forbidden: You cannot start exam for others"
        }

        const { studentId, examId } = body

        // Debug Log เพื่อดูค่าจริงที่ระบบเห็น
        console.log(
          `[DEBUG] User: ${user.username}, Class: "${user.classRoom}" trying to start Exam: ${examId}`
        )

        // [STRICT] ตรวจสอบว่ามีห้องเรียนหรือไม่
        if (!user.classRoom) {
          set.status = 403
          return "Student has no classroom assigned"
        }

        // 3. ค้นหาตารางสอบ (Schedule) ของห้องเรียนนี้
        const schedule = await prisma.examSchedule.findFirst({
          where: {
            examId: examId,
            classRoom: user.classRoom, // ใช้ค่าจาก DB ล่าสุด
            isActive: true, // ต้องเปิด Active แล้วเท่านั้น
          },
        })

        if (!schedule) {
          set.status = 403
          return "Exam is not scheduled or not active for your class"
        }

        // 4. ตรวจสอบเวลาปัจจุบัน (ต้องอยู่ในช่วง Start - End ของตาราง)
        const now = new Date()
        if (now < schedule.startTime || now > schedule.endTime) {
          console.log(
            `[DEBUG] Outside Time: Now=${now}, Schedule=${schedule.startTime} to ${schedule.endTime}`
          )
          set.status = 403
          return "Outside of exam hours"
        }

        // 5. หา Exam หลักเพื่อเอา Duration
        const exam = await prisma.exam.findUnique({ where: { id: examId } })
        if (!exam) {
          set.status = 404
          return "Exam not found"
        }

        // 6. ค้นหา Session เดิม หรือ สร้างใหม่
        let session = await prisma.examSession.findUnique({
          where: { studentId_examId: { studentId, examId } },
        })

        if (!session) {
          // คำนวณ expiresAt
          // หมดเวลาเมื่อ: (เริ่มทำ + ระยะเวลาสอบ) หรือ (หมดเวลาของ Schedule) อย่างใดอย่างหนึ่งถึงก่อน
          const durationExpires = new Date(
            now.getTime() + exam.durationMinutes * 60000
          )
          const scheduleExpires = schedule.endTime

          // เลือกเวลาที่สั้นกว่า (Min)
          const finalExpires =
            durationExpires < scheduleExpires
              ? durationExpires
              : scheduleExpires

          session = await prisma.examSession.create({
            data: {
              studentId,
              examId,
              startTime: now,
              expiresAt: finalExpires,
              remainingTime: exam.durationMinutes * 60,
              status: "ONGOING",
            },
          })
        }

        // ถ้าส่งไปแล้ว ห้ามเข้าซ้ำ
        if (session.status === "SUBMITTED") {
          set.status = 403
          return { status: "SUBMITTED", message: "Exam already submitted" }
        }

        return { sessionId: session.id, status: session.status }
      } catch (e: any) {
        console.error(e)
        set.status = e.message.includes("Unauthorized") ? 401 : 500
        return e.message
      }
    },
    {
      body: t.Object({
        studentId: t.Number(),
        examId: t.Number(),
      }),
    }
  )

  // 2. โหลดข้อมูลการสอบ (Load Session + Timer + Randomization)
  .get(
    "/session/:sessionId",
    async ({ params: { sessionId }, headers, set }) => {
      try {
        const user = getUser(headers)
        const id = Number(sessionId)

        const session = await prisma.examSession.findUnique({
          where: { id },
          include: {
            student: {
              select: {
                id: true,
                username: true,
                fullName: true,
                classRoom: true,
              },
            },
            exam: {
              include: {
                questions: {
                  include: {
                    choices: {
                      // [SECURITY] ไม่ส่ง field isCorrect ไปที่ Frontend
                      select: { id: true, choiceText: true, imageUrl: true },
                    },
                  },
                },
              },
            },
            answers: true, // โหลดคำตอบเดิม (Resume)
          },
        })

        if (!session) {
          set.status = 404
          return "Session not found"
        }

        // [STRICT] ตรวจสอบความเป็นเจ้าของ
        if (user.role === "STUDENT" && session.studentId !== user.userId) {
          set.status = 403
          return "Forbidden: This is not your session"
        }

        // --- A. Server-Side Time Calculation ---
        const now = new Date()
        // เวลาที่เหลือจริง (วินาที) = เวลาหมดอายุ - เวลาปัจจุบัน
        let realRemainingSeconds = Math.floor(
          (new Date(session.expiresAt).getTime() - now.getTime()) / 1000
        )
        if (realRemainingSeconds < 0) realRemainingSeconds = 0

        // --- B. Randomization Logic ---
        const examData = { ...session.exam }
        let questions = [...examData.questions]

        // Seed: ใช้ SessionID + StudentID เพื่อให้ลำดับคงที่สำหรับคนเดิมเสมอ
        const baseSeed = session.id + session.student.id

        // สลับข้อ
        if (session.exam.isRandomQuestion) {
          questions = seededShuffle(questions, baseSeed)
        }

        // สลับตัวเลือก
        if (session.exam.isRandomChoice) {
          questions = questions.map((q) => {
            const choices = [...q.choices]
            return {
              ...q,
              choices: seededShuffle(choices, baseSeed + q.id),
            }
          })
        }

        examData.questions = questions

        return {
          ...session,
          exam: examData,
          remainingTime: realRemainingSeconds,
        }
      } catch (e: any) {
        set.status = 401
        return e.message
      }
    }
  )

  // 3. บันทึกคำตอบ (Auto-save)
  .post(
    "/answer",
    async ({ body, headers, set }) => {
      try {
        const user = getUser(headers)
        const { sessionId, questionId, selectedChoiceId } = body

        // ... (Logic ตรวจสอบสิทธิ์ เหมือนเดิม) ...
        const session = await prisma.examSession.findUnique({
          where: { id: sessionId },
        })
        if (!session) {
          set.status = 404
          return "Session not found"
        }
        if (session.studentId !== user.userId) {
          set.status = 403
          return "Forbidden"
        }
        if (session.status !== "ONGOING") {
          set.status = 403
          return "Exam is closed"
        }

        const gracePeriod = 20 * 1000
        if (
          new Date().getTime() >
          new Date(session.expiresAt).getTime() + gracePeriod
        ) {
          set.status = 403
          return "Time is up"
        }

        // [FIX] เพิ่มการดักจับ Race Condition
        try {
          const answer = await prisma.studentAnswer.upsert({
            where: {
              sessionId_questionId: { sessionId, questionId },
            },
            update: { selectedChoiceId, updatedAt: new Date() },
            create: { sessionId, questionId, selectedChoiceId },
          })
          return { success: true, savedAt: answer.updatedAt }
        } catch (upsertError: any) {
          // ถ้า Error P2002 แปลว่ามีคนแย่ง Create ตัดหน้าไปแล้ว -> ให้เรา Update ทับไปเลย
          if (upsertError.code === "P2002") {
            const answer = await prisma.studentAnswer.update({
              where: { sessionId_questionId: { sessionId, questionId } },
              data: { selectedChoiceId, updatedAt: new Date() },
            })
            return { success: true, savedAt: answer.updatedAt }
          }
          throw upsertError // ถ้าเป็น error อื่นให้โยนออกไป
        }
      } catch (e: any) {
        console.error("Save Error:", e)
        set.status = 500
        return "Save failed"
      }
    },
    {
      // ... schema เดิม
      body: t.Object({
        sessionId: t.Number(),
        questionId: t.Number(),
        selectedChoiceId: t.Number(),
      }),
    }
  )

  // 4. ส่งข้อสอบ (Submit)
  .post(
    "/submit",
    async ({ body, headers, set }) => {
      try {
        const user = getUser(headers)
        const { sessionId } = body

        const session = await prisma.examSession.findUnique({
          where: { id: sessionId },
        })
        if (!session) {
          set.status = 404
          return "Not found"
        }

        if (session.studentId !== user.userId) {
          set.status = 403
          return "Forbidden"
        }

        // Update status
        await prisma.examSession.update({
          where: { id: sessionId },
          data: { status: "SUBMITTED" },
        })
        return { success: true }
      } catch (e) {
        set.status = 500
        return "Submit failed"
      }
    },
    {
      body: t.Object({ sessionId: t.Number() }),
    }
  )
