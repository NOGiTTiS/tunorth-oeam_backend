import { Elysia, t } from "elysia"
import { PrismaClient } from "@prisma/client"
import { seededShuffle } from "../utils/shuffle"
import { getUser } from "../utils/guard"

const prisma = new PrismaClient()

export const takingController = new Elysia({ prefix: "/take" })

  // 1. เริ่มทำข้อสอบ (Start / Resume) -> เช็ค Schedule ของห้องเรียน
  .post(
    "/start",
    async ({ body, headers, set }) => {
      try {
        // [STRICT] ตรวจสอบสิทธิ์
        const user = getUser(headers)
        if (user.role === "STUDENT" && body.studentId !== user.userId) {
          set.status = 403
          return "Forbidden: Cannot start for others"
        }

        const { studentId, examId } = body

        // [NEW LOGIC] 1. ตรวจสอบว่ามี Schedule สำหรับห้องเรียนของนักเรียนหรือไม่
        if (!user.classRoom) {
          set.status = 403
          return "Student has no classroom assigned"
        }

        const schedule = await prisma.examSchedule.findFirst({
          where: {
            examId: examId,
            classRoom: user.classRoom,
            isActive: true, // ต้องเปิด Active แล้วเท่านั้น
          },
        })

        if (!schedule) {
          set.status = 403
          return "Exam is not scheduled or not active for your class"
        }

        // [NEW LOGIC] 2. ตรวจสอบเวลาปัจจุบัน (ต้องอยู่ในช่วง Start - End ของตาราง)
        const now = new Date()
        if (now < schedule.startTime || now > schedule.endTime) {
          set.status = 403
          return "Outside of exam hours"
        }

        // 3. หา Exam หลักเพื่อเอา Duration
        const exam = await prisma.exam.findUnique({ where: { id: examId } })
        if (!exam) {
          set.status = 404
          return "Exam not found"
        }

        // 4. Find or Create Session
        let session = await prisma.examSession.findUnique({
          where: { studentId_examId: { studentId, examId } },
        })

        if (!session) {
          // [NEW LOGIC] 3. คำนวณ expiresAt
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

        if (session.status === "SUBMITTED") {
          set.status = 403
          return "Exam already submitted"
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

  // 2. โหลดข้อมูลการสอบ (Load Session)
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
                    choices: { select: { id: true, choiceText: true } },
                  },
                },
              },
            },
            answers: true,
          },
        })

        if (!session) {
          set.status = 404
          return "Session not found"
        }

        if (user.role === "STUDENT" && session.studentId !== user.userId) {
          set.status = 403
          return "Forbidden"
        }

        // Server-Side Time Calculation
        const now = new Date()
        let realRemainingSeconds = Math.floor(
          (new Date(session.expiresAt).getTime() - now.getTime()) / 1000
        )
        if (realRemainingSeconds < 0) realRemainingSeconds = 0

        // Randomization Logic
        const examData = { ...session.exam }
        let questions = [...examData.questions]
        const baseSeed = session.id + session.student.id

        if (session.exam.isRandomQuestion) {
          questions = seededShuffle(questions, baseSeed)
        }

        if (session.exam.isRandomChoice) {
          questions = questions.map((q) => ({
            ...q,
            choices: seededShuffle([...q.choices], baseSeed + q.id),
          }))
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

  // 3. บันทึกคำตอบ
  .post(
    "/answer",
    async ({ body, headers, set }) => {
      try {
        const user = getUser(headers)
        const { sessionId, questionId, selectedChoiceId } = body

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
          return "Exam closed"
        }

        // Grace period 20s
        if (
          new Date().getTime() >
          new Date(session.expiresAt).getTime() + 20000
        ) {
          set.status = 403
          return "Time is up"
        }

        const answer = await prisma.studentAnswer.upsert({
          where: { sessionId_questionId: { sessionId, questionId } },
          update: { selectedChoiceId, updatedAt: new Date() },
          create: { sessionId, questionId, selectedChoiceId },
        })

        return { success: true, savedAt: answer.updatedAt }
      } catch (e) {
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

  // 4. ส่งข้อสอบ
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
