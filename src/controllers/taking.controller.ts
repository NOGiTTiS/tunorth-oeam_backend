import { Elysia, t } from "elysia"
import { PrismaClient } from "@prisma/client"
import { seededShuffle } from "../utils/shuffle" // ตรวจสอบว่ามีไฟล์นี้ตาม Step ก่อนหน้า

const prisma = new PrismaClient()

export const takingController = new Elysia({ prefix: "/take" })

  // 1. เริ่มทำข้อสอบ (Start / Resume)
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

          const now = new Date()
          // คำนวณเวลาหมดอายุ (Server Side) = ปัจจุบัน + ระยะเวลาสอบ (นาที)
          const expiresAt = new Date(
            now.getTime() + exam.durationMinutes * 60000
          )

          session = await prisma.examSession.create({
            data: {
              studentId,
              examId,
              startTime: now,
              expiresAt: expiresAt, // บันทึกเวลาหมดอายุ
              remainingTime: exam.durationMinutes * 60, // snapshot ค่าเริ่มต้น
              status: "ONGOING",
            },
          })
        }

        // ถ้าส่งไปแล้ว ห้ามเข้า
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

  // 2. โหลดข้อมูลการสอบ (Load Exam Content with Randomization & Timer)
  .get("/session/:sessionId", async ({ params: { sessionId }, set }) => {
    const id = Number(sessionId)

    const session = await prisma.examSession.findUnique({
      where: { id },
      include: {
        student: {
          select: { id: true, username: true, fullName: true, classRoom: true },
        },
        exam: {
          include: {
            questions: {
              include: {
                choices: {
                  // ไม่ส่ง isCorrect ไปที่ Frontend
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

    // --- A. Server-Side Time Calculation ---
    const now = new Date()
    // เวลาที่เหลือ (วินาที) = เวลาหมดอายุ - เวลาปัจจุบัน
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

    // 1. สลับข้อ
    if (session.exam.isRandomQuestion) {
      questions = seededShuffle(questions, baseSeed)
    }

    // 2. สลับตัวเลือก
    if (session.exam.isRandomChoice) {
      questions = questions.map((q) => {
        const choices = [...q.choices]
        // ใช้ seed ที่ต่างกันในแต่ละข้อ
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
  })

  // 3. บันทึกคำตอบ (Auto-save)
  .post(
    "/answer",
    async ({ body, set }) => {
      const { sessionId, questionId, selectedChoiceId } = body
      try {
        const answer = await prisma.studentAnswer.upsert({
          where: {
            sessionId_questionId: { sessionId, questionId },
          },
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
