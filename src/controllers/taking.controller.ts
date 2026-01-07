import { Elysia, t } from "elysia"
import { PrismaClient } from "@prisma/client"
import { seededShuffle } from "../utils/shuffle"

const prisma = new PrismaClient()

export const takingController = new Elysia({ prefix: "/take" })

  // 1. เริ่มทำข้อสอบ (Start / Resume)
  // ถ้านักเรียนเคยเข้าสอบแล้ว จะคืนค่า Session เดิม (Resume)
  // ถ้ายังไม่เคย จะสร้าง Session ใหม่
  .post(
    "/start",
    async ({ body, set }) => {
      const { studentId, examId } = body

      try {
        // เช็คว่ามี Session ค้างอยู่ไหม
        let session = await prisma.examSession.findUnique({
          where: {
            studentId_examId: { studentId, examId },
          },
        })

        // ถ้าไม่มี ให้สร้างใหม่
        if (!session) {
          const exam = await prisma.exam.findUnique({ where: { id: examId } })
          if (!exam) {
            set.status = 404
            return "Exam not found"
          }

          session = await prisma.examSession.create({
            data: {
              studentId,
              examId,
              remainingTime: exam.durationMinutes * 60, // แปลงเป็นวินาที
              status: "ONGOING",
            },
          })
        }

        // ถ้าถูก Submit ไปแล้ว ห้ามเข้า
        if (session.status === "SUBMITTED") {
          set.status = 403
          return "Exam already submitted"
        }

        return { sessionId: session.id, status: session.status }
      } catch (e) {
        console.error(e)
        set.status = 500
        return "Error starting exam"
      }
    },
    {
      body: t.Object({
        studentId: t.Number(),
        examId: t.Number(),
      }),
    }
  )

  // 2. โหลดข้อมูลการสอบ (Load Exam Content)
  // *สำคัญ* ต้องไม่ส่ง isCorrect ของ choices ออกไป
  .get("/session/:sessionId", async ({ params: { sessionId }, set }) => {
    const id = Number(sessionId)

    // 1. ดึงข้อมูล (เหมือนเดิม)
    const session = await prisma.examSession.findUnique({
      where: { id },
      include: {
        student: {
          select: { id: true, username: true, fullName: true, classRoom: true },
        }, // เอา id มาใช้เป็น seed
        exam: {
          include: {
            questions: {
              include: {
                choices: {
                  select: { id: true, choiceText: true },
                },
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

    // --- เพิ่ม Logic การสุ่มตรงนี้ ---

    // Clone ข้อมูลเพื่อไม่ให้กระทบ Object ต้นฉบับ (Optional but safe)
    const examData = { ...session.exam }
    let questions = [...examData.questions]

    // Seed หลักใช้ Session ID + Student ID (เพื่อให้ Unique ต่อรอบสอบและต่อนักเรียน)
    const baseSeed = session.id + session.student.id

    // 1. สลับข้อ (Random Questions)
    if (session.exam.isRandomQuestion) {
      questions = seededShuffle(questions, baseSeed)
    }

    // 2. สลับตัวเลือก (Random Choices)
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

    // แทนที่ questions เดิมด้วยอันที่สลับแล้ว
    examData.questions = questions

    // ส่งข้อมูลกลับ (โดยใช้ examData ที่สลับแล้ว)
    return {
      ...session,
      exam: examData,
    }
  })

  // 3. บันทึกคำตอบ (Auto-save)
  .post(
    "/answer",
    async ({ body, set }) => {
      const { sessionId, questionId, selectedChoiceId } = body

      try {
        // Upsert: ถ้ามีคำตอบเดิมให้แก้ ถ้าไม่มีให้สร้างใหม่
        const answer = await prisma.studentAnswer.upsert({
          where: {
            sessionId_questionId: { sessionId, questionId },
          },
          update: {
            selectedChoiceId,
            updatedAt: new Date(),
          },
          create: {
            sessionId,
            questionId,
            selectedChoiceId,
          },
        })
        return { success: true, savedAt: answer.updatedAt }
      } catch (e) {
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
    async ({ body }) => {
      const { sessionId } = body
      await prisma.examSession.update({
        where: { id: sessionId },
        data: { status: "SUBMITTED" },
      })
      return { success: true }
    },
    {
      body: t.Object({ sessionId: t.Number() }),
    }
  )
