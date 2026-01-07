import { Elysia, t } from "elysia"
import { PrismaClient } from "@prisma/client"
import { seededShuffle } from "../utils/shuffle" // ต้องมีไฟล์นี้ใน utils
import { getUser } from "../utils/guard" // ต้องมีไฟล์นี้ใน utils

const prisma = new PrismaClient()

export const takingController = new Elysia({ prefix: "/take" })

  // 1. เริ่มทำข้อสอบ (Start / Resume)
  .post(
    "/start",
    async ({ body, headers, set }) => {
      try {
        // [STRICT] 1. ตรวจสอบสิทธิ์ผู้ใช้งาน
        const user = getUser(headers)

        // [STRICT] 2. ตรวจสอบว่านักเรียนเริ่มสอบให้ตัวเองเท่านั้น (กันรับจ้างสอบ)
        if (user.role === "STUDENT" && body.studentId !== user.userId) {
          set.status = 403
          return "Forbidden: You cannot start exam for others"
        }

        const { studentId, examId } = body

        // [STRICT] 3. ตรวจสอบสถานะข้อสอบ
        const exam = await prisma.exam.findUnique({ where: { id: examId } })
        if (!exam) {
          set.status = 404
          return "Exam not found"
        }
        if (!exam.isActive) {
          set.status = 403
          return "Exam is closed"
        }

        // 4. ค้นหา Session เดิม หรือ สร้างใหม่
        let session = await prisma.examSession.findUnique({
          where: { studentId_examId: { studentId, examId } },
        })

        if (!session) {
          const now = new Date()
          // คำนวณเวลาหมดอายุ (Server Side) = ปัจจุบัน + ระยะเวลาสอบ
          const expiresAt = new Date(
            now.getTime() + exam.durationMinutes * 60000
          )

          session = await prisma.examSession.create({
            data: {
              studentId,
              examId,
              startTime: now,
              expiresAt: expiresAt,
              remainingTime: exam.durationMinutes * 60, // snapshot ค่าเริ่มต้น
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
                      select: { id: true, choiceText: true },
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

        // [STRICT] ตรวจสอบความเป็นเจ้าของ (อนุญาตให้ Admin/Teacher ดูได้เพื่อ Monitor)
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
        // Clone ข้อมูลเพื่อไม่ให้กระทบ Object ต้นฉบับ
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
            // ใช้ seed ที่ต่างกันในแต่ละข้อ (baseSeed + questionId)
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
          remainingTime: realRemainingSeconds, // ส่งเวลาที่คำนวณใหม่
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

        // [STRICT] 1. ดึง Session มาเช็คก่อน
        const session = await prisma.examSession.findUnique({
          where: { id: sessionId },
        })

        if (!session) {
          set.status = 404
          return "Session not found"
        }

        // [STRICT] 2. เช็คเจ้าของ
        if (session.studentId !== user.userId) {
          set.status = 403
          return "Forbidden: Not your session"
        }

        // [STRICT] 3. เช็คสถานะ (ต้อง ONGOING เท่านั้น)
        if (session.status !== "ONGOING") {
          set.status = 403
          return "Exam is closed/locked/submitted"
        }

        // [STRICT] 4. เช็คเวลา (ต้องไม่หมดอายุ)
        // ยอมให้ Delay ได้นิดหน่อย (เช่น 10-20 วินาที) เผื่อ Latency
        const gracePeriod = 20 * 1000
        if (
          new Date().getTime() >
          new Date(session.expiresAt).getTime() + gracePeriod
        ) {
          set.status = 403
          return "Time is up"
        }

        // ผ่านทุกด่าน -> บันทึกได้
        const answer = await prisma.studentAnswer.upsert({
          where: {
            sessionId_questionId: { sessionId, questionId },
          },
          update: { selectedChoiceId, updatedAt: new Date() },
          create: { sessionId, questionId, selectedChoiceId },
        })

        return { success: true, savedAt: answer.updatedAt }
      } catch (e: any) {
        console.error(e)
        set.status = 500
        return "Save failed"
      }
    },
    {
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

        // [STRICT] เช็คเจ้าของ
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
