import { Elysia, t } from "elysia"
import { PrismaClient } from "@prisma/client"
import { getUser } from "../utils/guard"

const prisma = new PrismaClient()

export const examController = new Elysia({ prefix: "/exams" })

  // 1. ดึงรายการข้อสอบทั้งหมด (Dashboard)
  .get("/", async ({ headers, set }) => {
    try {
      const user = getUser(headers)
      const currentUser = await prisma.user.findUnique({
        where: { id: user.userId },
      })

      if (!currentUser) {
        set.status = 401
        return "User not found"
      }

      // --- กรณีเป็นนักเรียน: ดึงเฉพาะของห้องตัวเอง + คำนวณคะแนน ---
      if (currentUser.role === "STUDENT") {
        if (!currentUser.classRoom) return []

        const exams = await prisma.exam.findMany({
          where: {
            schedules: {
              some: { classRoom: currentUser.classRoom, isActive: true },
            },
          },
          include: {
            _count: { select: { questions: true } },
            schedules: {
              where: { classRoom: currentUser.classRoom },
              select: { startTime: true, endTime: true, isActive: true },
            },
            // [NEW] ดึง Session ของนักเรียนคนนี้มาด้วย
            sessions: {
              where: { studentId: currentUser.id },
              include: { answers: true },
            },
            // [NEW] ดึงโจทย์และเฉลยมาคำนวณ (แต่จะไม่ส่งกลับไป Frontend ทั้งหมด)
            questions: {
              include: { choices: true },
            },
          },
          orderBy: { createdAt: "desc" },
        })

        // Map ข้อมูลเพื่อคำนวณคะแนนและสถานะ
        const result = exams.map((exam) => {
          const session = exam.sessions[0] // Session ของนักเรียนคนนี้
          let myScore: number | null = null
          let totalScore = 0

          // คำนวณคะแนนเต็มเสมอ
          exam.questions.forEach((q) => (totalScore += q.score))

          // Logic คำนวณคะแนนที่ได้ (เฉพาะเมื่อส่งแล้ว และ ครูเปิด Show Score)
          if (
            session &&
            (session.status === "SUBMITTED" || session.status === "LOCKED") &&
            exam.showScore
          ) {
            myScore = 0
            exam.questions.forEach((q) => {
              const studentAns = session.answers.find(
                (a) => a.questionId === q.id
              )
              if (studentAns?.selectedChoiceId) {
                const correctChoice = q.choices.find((c) => c.isCorrect)
                if (correctChoice?.id === studentAns.selectedChoiceId) {
                  myScore! += q.score
                }
              }
            })
          }

          // ตัดข้อมูล Sensitive (เฉลย) ออกก่อนส่งกลับ
          const { questions, sessions, ...examData } = exam

          return {
            ...examData,
            studentSession: session ? { status: session.status } : null,
            myScore, // คะแนนที่ได้ (หรือ null ถ้ายังไม่โชว์)
            totalScore, // คะแนนเต็ม
          }
        })

        return result
      }

      // --- กรณีเป็นครู/Admin: เห็นทั้งหมดเหมือนเดิม ---
      const exams = await prisma.exam.findMany({
        orderBy: { createdAt: "desc" },
        include: {
          _count: { select: { questions: true } },
          schedules: true,
        },
      })
      return exams
    } catch (e: any) {
      set.status = e.message.includes("Unauthorized") ? 401 : 500
      return e.message
    }
  })

  // 2. สร้างชุดข้อสอบใหม่ (Create)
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
          isRandomQuestion,
          isRandomChoice,
        } = body

        const newExam = await prisma.exam.create({
          data: {
            teacherId: user.userId,
            subjectName,
            title,
            durationMinutes,
            isRandomQuestion: isRandomQuestion || false,
            isRandomChoice: isRandomChoice || false,
            showScore: false, // Default ปิดไว้
          },
        })
        return newExam
      } catch (e) {
        set.status = 400
        return "Error"
      }
    },
    {
      body: t.Object({
        subjectName: t.String(),
        title: t.String(),
        durationMinutes: t.Number(),
        isRandomQuestion: t.Optional(t.Boolean()),
        isRandomChoice: t.Optional(t.Boolean()),
      }),
    }
  )

  // 3. เพิ่มตารางสอบ (Schedules)
  .post(
    "/:id/schedules",
    async ({ params: { id }, body, headers, set }) => {
      try {
        const user = getUser(headers)
        if (user.role === "STUDENT") {
          set.status = 403
          return "Forbidden"
        }

        const { classRooms, startTime, endTime } = body

        await prisma.$transaction(
          classRooms.map((room: string) =>
            prisma.examSchedule.create({
              data: {
                examId: Number(id),
                classRoom: room,
                startTime: new Date(startTime),
                endTime: new Date(endTime),
                isActive: false,
              },
            })
          )
        )
        return { success: true }
      } catch (e) {
        set.status = 400
        return "Failed to add schedule"
      }
    },
    {
      body: t.Object({
        classRooms: t.Array(t.String()),
        startTime: t.String(),
        endTime: t.String(),
      }),
    }
  )

  // 4. ดึงตารางสอบ
  .get("/:id/schedules", async ({ params: { id }, headers, set }) => {
    try {
      const user = getUser(headers)
      if (user.role === "STUDENT") {
        set.status = 403
        return "Forbidden"
      }

      return await prisma.examSchedule.findMany({
        where: { examId: Number(id) },
        orderBy: { classRoom: "asc" },
      })
    } catch (e) {
      set.status = 500
      return "Error"
    }
  })

  // 5. เปิด/ปิด ตารางสอบ
  .patch(
    "/schedules/:scheduleId/toggle",
    async ({ params: { scheduleId }, body, headers, set }) => {
      try {
        const user = getUser(headers)
        if (user.role === "STUDENT") {
          set.status = 403
          return "Forbidden"
        }

        const { isActive } = body
        return await prisma.examSchedule.update({
          where: { id: Number(scheduleId) },
          data: { isActive },
        })
      } catch (e) {
        set.status = 400
        return "Update failed"
      }
    },
    {
      body: t.Object({ isActive: t.Boolean() }),
    }
  )

  // 6. ลบตารางสอบ
  .delete(
    "/schedules/:scheduleId",
    async ({ params: { scheduleId }, headers, set }) => {
      try {
        const user = getUser(headers)
        if (user.role === "STUDENT") {
          set.status = 403
          return "Forbidden"
        }

        await prisma.examSchedule.delete({ where: { id: Number(scheduleId) } })
        return { success: true }
      } catch (e) {
        set.status = 400
        return "Delete failed"
      }
    }
  )

  // 7. แก้ไขรายละเอียดข้อสอบ (Update Settings)
  .put(
    "/:id",
    async ({ params: { id }, body, headers, set }) => {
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
          isRandomQuestion,
          isRandomChoice,
          showScore, // [NEW] รับค่านี้เพิ่ม
        } = body

        const updatedExam = await prisma.exam.update({
          where: { id: Number(id) },
          data: {
            subjectName,
            title,
            durationMinutes,
            isRandomQuestion,
            isRandomChoice,
            showScore, // [NEW] อัปเดตลง DB
          },
        })
        return updatedExam
      } catch (e) {
        console.error(e)
        set.status = 400
        return "Update failed"
      }
    },
    {
      body: t.Object({
        subjectName: t.String(),
        title: t.String(),
        durationMinutes: t.Number(),
        isRandomQuestion: t.Boolean(),
        isRandomChoice: t.Boolean(),
        showScore: t.Optional(t.Boolean()), // [NEW] Optional
      }),
    }
  )

  // 8. ลบชุดข้อสอบ (Cascading Delete)
  .delete("/:id", async ({ params: { id }, headers, set }) => {
    try {
      const user = getUser(headers)
      if (user.role === "STUDENT") {
        set.status = 403
        return "Forbidden"
      }

      const examId = Number(id)

      await prisma.$transaction(async (tx) => {
        const sessions = await tx.examSession.findMany({
          where: { examId },
          select: { id: true },
        })
        const sessionIds = sessions.map((s) => s.id)

        if (sessionIds.length > 0) {
          await tx.studentAnswer.deleteMany({
            where: { sessionId: { in: sessionIds } },
          })
          await tx.cheatingLog.deleteMany({
            where: { sessionId: { in: sessionIds } },
          })
          await tx.examSession.deleteMany({ where: { id: { in: sessionIds } } })
        }

        await tx.examSchedule.deleteMany({ where: { examId } })

        const questions = await tx.question.findMany({
          where: { examId },
          select: { id: true },
        })
        const questionIds = questions.map((q) => q.id)

        if (questionIds.length > 0) {
          await tx.choice.deleteMany({
            where: { questionId: { in: questionIds } },
          })
        }

        await tx.question.deleteMany({ where: { examId } })
        await tx.exam.delete({ where: { id: examId } })
      })

      return { success: true }
    } catch (e: any) {
      console.error("Delete Error:", e)
      set.status = 400
      return "Delete failed: " + e.message
    }
  })

  // 9. ดึงรายละเอียดข้อสอบ (สำหรับ Teacher)
  .get("/:id", async ({ params: { id }, headers, set }) => {
    try {
      const user = getUser(headers)
      if (user.role === "STUDENT") {
        set.status = 403
        return "Forbidden"
      }

      const exam = await prisma.exam.findUnique({
        where: { id: Number(id) },
        include: { questions: { include: { choices: true } } },
      })
      if (!exam) {
        set.status = 404
        return "Not found"
      }
      return exam
    } catch (e: any) {
      set.status = 401
      return e.message
    }
  })

  // 10. Monitor List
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
      return "Error"
    }
  })

  // 11. Report
  .get("/:id/report", async ({ params: { id }, headers, set }) => {
    try {
      const user = getUser(headers)
      if (user.role === "STUDENT") {
        set.status = 403
        return "Forbidden"
      }

      const examId = Number(id)
      const exam = await prisma.exam.findUnique({
        where: { id: examId },
        include: { questions: { include: { choices: true } } },
      })

      if (!exam) {
        set.status = 404
        return "Exam not found"
      }

      const sessions = await prisma.examSession.findMany({
        where: { examId },
        include: {
          student: {
            select: { username: true, fullName: true, classRoom: true },
          },
          answers: true,
        },
      })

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
            if (selectedChoice?.isCorrect) obtainedScore += q.score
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
      set.status = 500
      return "Failed to generate report"
    }
  })
