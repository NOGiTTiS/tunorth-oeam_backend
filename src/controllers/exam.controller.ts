import { Elysia, t } from "elysia"
import { PrismaClient } from "@prisma/client"

const prisma = new PrismaClient()

export const examController = new Elysia({ prefix: "/exams" })

  // 1. ดึงรายการข้อสอบทั้งหมด (Dashboard)
  .get("/", async ({ set }) => {
    try {
      const exams = await prisma.exam.findMany({
        orderBy: { createdAt: "desc" },
        include: { _count: { select: { questions: true } } },
      })
      return exams
    } catch (e) {
      set.status = 500
      return "Internal Server Error"
    }
  })

  // 2. ดึงรายละเอียดข้อสอบ 1 ชุด (หน้า Edit)
  .get("/:id", async ({ params: { id }, set }) => {
    const exam = await prisma.exam.findUnique({
      where: { id: Number(id) },
      include: {
        questions: {
          include: { choices: true },
        },
      },
    })
    if (!exam) {
      set.status = 404
      return "Exam not found"
    }
    return exam
  })

  // 3. สร้างชุดข้อสอบใหม่ (Create) - UPDATED!
  .post(
    "/",
    async ({ body, set }) => {
      // รับค่า isRandomQuestion, isRandomChoice เพิ่มเข้ามา
      const {
        teacherId,
        subjectName,
        title,
        durationMinutes,
        startDatetime,
        endDatetime,
        isRandomQuestion,
        isRandomChoice,
      } = body

      try {
        const newExam = await prisma.exam.create({
          data: {
            teacherId,
            subjectName,
            title,
            durationMinutes,
            startDatetime: new Date(startDatetime),
            endDatetime: new Date(endDatetime),
            isActive: false,
            // บันทึกค่าการสุ่ม (ถ้าไม่ส่งมาให้เป็น false)
            isRandomQuestion: isRandomQuestion || false,
            isRandomChoice: isRandomChoice || false,
          },
        })
        return newExam
      } catch (e) {
        console.error(e)
        set.status = 400
        return "Cannot create exam"
      }
    },
    {
      // เพิ่ม Validation Schema
      body: t.Object({
        teacherId: t.Number(),
        subjectName: t.String(),
        title: t.String(),
        durationMinutes: t.Number(),
        startDatetime: t.String(),
        endDatetime: t.String(),
        isRandomQuestion: t.Optional(t.Boolean()), // Optional
        isRandomChoice: t.Optional(t.Boolean()), // Optional
      }),
    }
  )

  // 4. ลบชุดข้อสอบ
  .delete("/:id", async ({ params: { id } }) => {
    await prisma.exam.delete({ where: { id: Number(id) } })
    return { success: true }
  })

  // 5. เปิด/ปิด การสอบ (Toggle Active)
  .patch(
    "/:id/toggle",
    async ({ params: { id }, body, set }) => {
      const { isActive } = body as { isActive: boolean }
      try {
        const updated = await prisma.exam.update({
          where: { id: Number(id) },
          data: { isActive },
        })
        return updated
      } catch (e) {
        set.status = 400
        return "Update failed"
      }
    },
    {
      body: t.Object({ isActive: t.Boolean() }),
    }
  )

  // 6. ดึงสถานะนักเรียน (Monitor List)
  .get("/:id/sessions", async ({ params: { id }, set }) => {
    try {
      const sessions = await prisma.examSession.findMany({
        where: { examId: Number(id) },
        include: {
          student: {
            select: { username: true, fullName: true, classRoom: true },
          },
        },
        orderBy: { student: { username: "asc" } },
      })
      return sessions
    } catch (e) {
      set.status = 500
      return "Error fetching sessions"
    }
  })

  // 7. ดึงรายงานผลคะแนน (Report)
  .get("/:id/report", async ({ params: { id }, set }) => {
    try {
      const examId = Number(id)

      // 1. ดึงเฉลย
      const exam = await prisma.exam.findUnique({
        where: { id: examId },
        include: {
          questions: {
            include: { choices: true },
          },
        },
      })

      if (!exam) {
        set.status = 404
        return "Exam not found"
      }

      // 2. ดึงคำตอบ
      const sessions = await prisma.examSession.findMany({
        where: { examId },
        include: {
          student: {
            select: { username: true, fullName: true, classRoom: true },
          },
          answers: true,
        },
      })

      // 3. คำนวณคะแนน
      const report = sessions.map((session) => {
        let totalScore = 0
        let obtainedScore = 0

        exam.questions.forEach((q) => {
          totalScore += q.score
          const studentAns = session.answers.find((a) => a.questionId === q.id)
          if (studentAns && studentAns.selectedChoiceId) {
            const selectedChoice = q.choices.find(
              (c) => c.id === studentAns.selectedChoiceId
            )
            if (selectedChoice?.isCorrect) {
              obtainedScore += q.score
            }
          }
        })

        return {
          sessionId: session.id,
          studentId: session.studentId,
          studentName: session.student.fullName,
          studentCode: session.student.username,
          classRoom: session.student.classRoom,
          status: session.status,
          obtainedScore,
          totalScore,
          percentage:
            totalScore > 0
              ? ((obtainedScore / totalScore) * 100).toFixed(2)
              : "0.00",
        }
      })

      return report
    } catch (e) {
      console.error(e)
      set.status = 500
      return "Failed to generate report"
    }
  })
