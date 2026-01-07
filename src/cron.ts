import { PrismaClient } from "@prisma/client"

const prisma = new PrismaClient()

export function startCronJobs() {
  console.log("⏰ Cron Job started: Auto-submit checker running...")

  // ตรวจสอบทุกๆ 10 วินาที (ปรับเวลาได้ตามความเหมาะสม)
  setInterval(async () => {
    try {
      const now = new Date()

      // 1. หา Session ที่สถานะ ONGOING และ เลยเวลาหมดอายุแล้ว
      const expiredSessions = await prisma.examSession.findMany({
        where: {
          status: "ONGOING",
          expiresAt: {
            lt: now, // Less than now (เวลาหมดอายุ น้อยกว่า ปัจจุบัน)
          },
        },
        select: { id: true }, // ดึงแค่ ID มาก็พอ
      })

      if (expiredSessions.length > 0) {
        const ids = expiredSessions.map((s) => s.id)
        console.log(
          `⌛ Auto-submitting ${ids.length} sessions: ${ids.join(", ")}`
        )

        // 2. อัปเดตสถานะเป็น SUBMITTED ทีเดียวทั้งหมด
        await prisma.examSession.updateMany({
          where: {
            id: { in: ids },
          },
          data: {
            status: "SUBMITTED",
          },
        })

        // (Optional) ตรงนี้อาจจะยิง Socket บอก Client ว่า "คุณหมดเวลาแล้ว" ได้
      }
    } catch (error) {
      console.error("Cron Job Error:", error)
    }
  }, 10000) // 10000 ms = 10 วินาที
}
