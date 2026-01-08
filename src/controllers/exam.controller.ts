import { Elysia, t } from "elysia"
import { PrismaClient } from "@prisma/client"
import { getUser } from "../utils/guard"

const prisma = new PrismaClient()

export const examController = new Elysia({ prefix: "/exams" })

  // 1. ดึงรายการข้อสอบทั้งหมด (Dashboard)
  .get("/", async ({ headers, set }) => {
    try {
      // 1. แกะ Token เอาแค่ ID
      const tokenUser = getUser(headers)

      // [FIX] 2. ดึงข้อมูล User ล่าสุดจาก Database (เพื่อเอาห้องเรียนปัจจุบัน)
      const currentUser = await prisma.user.findUnique({
        where: { id: tokenUser.userId },
      })

      if (!currentUser) {
        set.status = 401
        return "User not found"
      }

      // กรณีเป็นนักเรียน: กรองตามห้องเรียนปัจจุบัน (Real-time ClassRoom)
      if (currentUser.role === "STUDENT") {
        // ถ้าไม่มีห้องเรียน ให้ไม่เห็นอะไรเลย
        if (!currentUser.classRoom) return []

        const exams = await prisma.exam.findMany({
          where: {
            schedules: {
              some: {
                classRoom: currentUser.classRoom, // ใช้ค่าล่าสุดจาก DB
                isActive: true,
              },
            },
          },
          include: {
            _count: { select: { questions: true } },
            // ดึง Schedule ของห้องตัวเองมาด้วย
            schedules: {
              where: { classRoom: currentUser.classRoom },
              select: { startTime: true, endTime: true, isActive: true },
            },
          },
          orderBy: { createdAt: "desc" },
        })
        return exams
      }

      // กรณีเป็นครู/Admin: เห็นทั้งหมด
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

  // 2. สร้างชุดข้อสอบใหม่ (Content Only)
  // *หมายเหตุ: ตัด start/end datetime ออก เพราะย้ายไป Schedule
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
        isRandomQuestion: t.Optional(t.Boolean()),
        isRandomChoice: t.Optional(t.Boolean()),
      }),
    }
  )

  // 3. เพิ่มตารางสอบ (Schedules) ให้ห้องเรียน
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

        // สร้าง Schedule ทีละห้อง
        await prisma.$transaction(
          classRooms.map((room: string) =>
            prisma.examSchedule.create({
              data: {
                examId: Number(id),
                classRoom: room,
                startTime: new Date(startTime),
                endTime: new Date(endTime),
                isActive: false, // Default ปิดไว้ก่อน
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

  // 4. ดึงตารางสอบของวิชาหนึ่งๆ (สำหรับครู)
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

  // 5. เปิด/ปิด การสอบตามตาราง (Toggle Schedule)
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

  // [NEW] ลบตารางสอบ (Delete Schedule)
  .delete(
    "/schedules/:scheduleId",
    async ({ params: { scheduleId }, headers, set }) => {
      try {
        const user = getUser(headers)
        if (user.role === "STUDENT") {
          set.status = 403
          return "Forbidden"
        }

        await prisma.examSchedule.delete({
          where: { id: Number(scheduleId) },
        })
        return { success: true }
      } catch (e) {
        set.status = 400
        return "Delete failed"
      }
    }
  )

  // [NEW] แก้ไขรายละเอียดข้อสอบ (Update Exam Metadata)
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
        } = body

        const updatedExam = await prisma.exam.update({
          where: { id: Number(id) },
          data: {
            subjectName,
            title,
            durationMinutes,
            isRandomQuestion,
            isRandomChoice,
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
      }),
    }
  )

  // 6. ลบชุดข้อสอบ (Cascading Delete Manual)
  .delete("/:id", async ({ params: { id }, headers, set }) => {
    try {
      const user = getUser(headers)
      // อนุญาตเฉพาะครูและแอดมิน
      if (user.role === "STUDENT") {
        set.status = 403
        return "Forbidden"
      }

      const examId = Number(id)

      // ใช้ Transaction เพื่อลบข้อมูลให้หมดจดทุกตาราง
      await prisma.$transaction(async (tx) => {
        // 1. หา Session การสอบทั้งหมดของวิชานี้
        const sessions = await tx.examSession.findMany({
          where: { examId },
          select: { id: true },
        })
        const sessionIds = sessions.map((s) => s.id)

        if (sessionIds.length > 0) {
          // 2. ลบคำตอบของนักเรียน (StudentAnswer)
          await tx.studentAnswer.deleteMany({
            where: { sessionId: { in: sessionIds } },
          })

          // 3. ลบประวัติการโกง (CheatingLog)
          await tx.cheatingLog.deleteMany({
            where: { sessionId: { in: sessionIds } },
          })

          // 4. ลบ Session การสอบ (ExamSession)
          await tx.examSession.deleteMany({
            where: { id: { in: sessionIds } },
          })
        }

        // 5. ลบตารางสอบ (ExamSchedule)
        await tx.examSchedule.deleteMany({
          where: { examId },
        })

        // 6. ลบตัวเลือก (Choice) - เผื่อกรณี Schema ไม่ได้ทำ Cascade
        // หา Question ID ทั้งหมดก่อน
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

        // 7. ลบโจทย์ (Question)
        await tx.question.deleteMany({
          where: { examId },
        })

        // 8. สุดท้าย... ลบตัวข้อสอบ (Exam)
        await tx.exam.delete({
          where: { id: examId },
        })
      })

      return { success: true }
    } catch (e: any) {
      console.error("Delete Error:", e) // ดู Error จริงใน Terminal ฝั่ง Backend
      set.status = 400
      return "Delete failed: " + e.message
    }
  })

  // 7. ดึงรายละเอียดข้อสอบ (Deep Detail for Teacher)
  .get("/:id", async ({ params: { id }, headers, set }) => {
    try {
      const user = getUser(headers)
      if (user.role === "STUDENT") {
        set.status = 403
        return "Forbidden"
      }

      const exam = await prisma.exam.findUnique({
        where: { id: Number(id) },
        include: {
          questions: { include: { choices: true } },
        },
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

  // 8. Monitor List (ดูรายชื่อคนสอบตามห้อง)
  .get("/:id/sessions", async ({ params: { id }, headers, set }) => {
    try {
      const user = getUser(headers)
      if (user.role === "STUDENT") {
        set.status = 403
        return "Forbidden"
      }

      // อาจจะเพิ่ม filter ตาม Schedule ห้องได้ในอนาคต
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

  // 9. Report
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
