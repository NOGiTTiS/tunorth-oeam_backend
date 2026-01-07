import { Elysia, t } from "elysia"
import { PrismaClient } from "@prisma/client"
import { getUser } from "../utils/guard" // ฟังก์ชันตรวจสอบ Token

const prisma = new PrismaClient()

export const examController = new Elysia({ prefix: "/exams" })

  // 1. ดึงรายการข้อสอบทั้งหมด (Dashboard)
  .get("/", async ({ headers, set }) => {
    try {
      const user = getUser(headers)

      // ถ้าเป็นนักเรียน ให้เห็นเฉพาะวิชาที่เปิดสอบ (Active)
      // หรือถ้าเป็นระบบนี้ นักเรียนจะดูผ่าน Dashboard แยก แต่กันไว้ก่อน
      const whereCondition = user.role === "STUDENT" ? { isActive: true } : {}

      const exams = await prisma.exam.findMany({
        where: whereCondition,
        orderBy: { createdAt: "desc" },
        include: { _count: { select: { questions: true } } },
      })
      return exams
    } catch (e: any) {
      set.status = e.message.includes("Unauthorized") ? 401 : 500
      return e.message
    }
  })

  // 2. ดึงรายละเอียดข้อสอบ 1 ชุด (หน้า Edit)
  .get("/:id", async ({ params: { id }, headers, set }) => {
    try {
      const user = getUser(headers)

      // [SECURITY] ห้ามเด็กนักเรียนแอบดูเฉลยผ่าน Route นี้
      if (user.role === "STUDENT") {
        set.status = 403
        return "Forbidden: Students cannot view exam details"
      }

      const exam = await prisma.exam.findUnique({
        where: { id: Number(id) },
        include: {
          questions: {
            include: { choices: true }, // ครูเห็นเฉลยได้
          },
        },
      })

      if (!exam) {
        set.status = 404
        return "Exam not found"
      }
      return exam
    } catch (e: any) {
      set.status = 401
      return e.message
    }
  })

  // 3. สร้างชุดข้อสอบใหม่ (Create)
  .post(
    "/",
    async ({ body, headers, set }) => {
      try {
        const user = getUser(headers)
        if (user.role === "STUDENT") {
          set.status = 403
          return "Forbidden"
        }

        const {
          subjectName,
          title,
          durationMinutes,
          startDatetime,
          endDatetime,
          isRandomQuestion,
          isRandomChoice,
        } = body

        const newExam = await prisma.exam.create({
          data: {
            teacherId: user.userId, // ใช้ ID จาก Token ของครู
            subjectName,
            title,
            durationMinutes,
            startDatetime: new Date(startDatetime),
            endDatetime: new Date(endDatetime),
            isActive: false,
            isRandomQuestion: isRandomQuestion || false,
            isRandomChoice: isRandomChoice || false,
          },
        })
        return newExam
      } catch (e: any) {
        console.error(e)
        set.status = 400
        return "Cannot create exam"
      }
    },
    {
      body: t.Object({
        subjectName: t.String(),
        title: t.String(),
        durationMinutes: t.Number(),
        startDatetime: t.String(),
        endDatetime: t.String(),
        isRandomQuestion: t.Optional(t.Boolean()),
        isRandomChoice: t.Optional(t.Boolean()),
      }),
    }
  )

  // 4. ลบชุดข้อสอบ
  .delete("/:id", async ({ params: { id }, headers, set }) => {
    try {
      const user = getUser(headers)
      if (user.role === "STUDENT") {
        set.status = 403
        return "Forbidden"
      }

      await prisma.exam.delete({ where: { id: Number(id) } })
      return { success: true }
    } catch (e) {
      set.status = 400
      return "Delete failed"
    }
  })

  // 5. เปิด/ปิด การสอบ (Toggle Active)
  .patch(
    "/:id/toggle",
    async ({ params: { id }, body, headers, set }) => {
      try {
        const user = getUser(headers)
        if (user.role === "STUDENT") {
          set.status = 403
          return "Forbidden"
        }

        const { isActive } = body as { isActive: boolean }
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
  .get("/:id/sessions", async ({ params: { id }, headers, set }) => {
    try {
      const user = getUser(headers)
      if (user.role === "STUDENT") {
        set.status = 403
        return "Forbidden"
      }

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

  // 7. ดึงรายงานผลคะแนน (Report & Calculation)
  .get("/:id/report", async ({ params: { id }, headers, set }) => {
    try {
      const user = getUser(headers)
      if (user.role === "STUDENT") {
        set.status = 403
        return "Forbidden"
      }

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

      // 2. ดึงคำตอบของนักเรียนทั้งหมด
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

          // หาคำตอบของนักเรียนในข้อนี้
          const studentAns = session.answers.find((a) => a.questionId === q.id)

          if (studentAns && studentAns.selectedChoiceId) {
            // หา Choice ที่นักเรียนเลือก
            const selectedChoice = q.choices.find(
              (c) => c.id === studentAns.selectedChoiceId
            )
            // ตรวจคำตอบ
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
