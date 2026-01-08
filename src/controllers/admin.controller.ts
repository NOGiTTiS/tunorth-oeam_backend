import { Elysia } from "elysia"
import { PrismaClient } from "@prisma/client"
import { getUser } from "../utils/guard"

const prisma = new PrismaClient()

export const adminController = new Elysia({ prefix: "/admin" })

  // ดึงข้อมูลสรุป Dashboard (Stats)
  .get("/stats", async ({ headers, set }) => {
    try {
      const user = getUser(headers)
      if (user.role !== "ADMIN") {
        set.status = 403
        return "Forbidden"
      }

      // ดึงข้อมูลแบบ Parallel เพื่อความเร็ว
      const [studentCount, teacherCount, examCount, activeSessions] =
        await Promise.all([
          prisma.user.count({ where: { role: "STUDENT" } }),
          prisma.user.count({ where: { role: "TEACHER" } }),
          prisma.user.count({ where: { role: "ADMIN" } }),
          prisma.examSession.count({ where: { status: "ONGOING" } }), // กำลังสอบอยู่
        ])

      // ดึงรายการสอบล่าสุด 5 รายการ
      const recentActivities = await prisma.examSession.findMany({
        take: 5,
        orderBy: { startTime: "desc" },
        include: {
          student: { select: { fullName: true, username: true } },
          exam: { select: { subjectName: true, title: true } },
        },
      })

      return {
        counts: {
          students: studentCount,
          teachers: teacherCount,
          admins: examCount, // แก้ตัวแปรผิดนิดหน่อยใน code จริงควรเป็น adminCount
          activeSessions,
        },
        recentActivities,
      }
    } catch (e: any) {
      set.status = e.message.includes("Unauthorized") ? 401 : 500
      return e.message
    }
  })
