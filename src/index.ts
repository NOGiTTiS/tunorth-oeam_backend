import { Elysia } from "elysia"
import { cors } from "@elysiajs/cors"
import { swagger } from "@elysiajs/swagger"
import { Server } from "socket.io"
import { PrismaClient } from "@prisma/client"

// Import Controllers
import { authController } from "./controllers/auth.controller"
import { examController } from "./controllers/exam.controller"
import { questionController } from "./controllers/question.controller"
import { takingController } from "./controllers/taking.controller"
import { userController } from "./controllers/user.controller"
import { uploadController } from "./controllers/upload.controller"
import { adminController } from "./controllers/admin.controller"

// Import Cron Job
import { startCronJobs } from "./cron"



const prisma = new PrismaClient()

const app = new Elysia()
  .use(cors())
  .use(swagger())

  // Register Controllers
  .use(authController)
  .use(userController)
  .use(examController)
  .use(questionController)
  .use(takingController)
  .use(uploadController)
  .use(adminController)

  .get("/", () => "TUNorth-OEAM API is Running 🚀")
  .listen(8000)

console.log(`🦊 Backend running at ${app.server?.hostname}:${app.server?.port}`)

// Start Cron Jobs (Auto-submit checking)
startCronJobs()

// --- Socket.io Setup (Standalone Port 8001) ---
const io = new Server({
  cors: {
    origin: process.env.CLIENT_URL || "http://localhost:3000",
    methods: ["GET", "POST"],
  },
})

io.listen(8001)
console.log(`🔌 Socket.io running at port 8001`)

io.on("connection", (socket) => {
  // Student Join Room
  socket.on("join_exam_room", (examId) => {
    socket.join(`exam_${examId}`)
  })

  // Teacher Join Room
  socket.on("join_teacher_room", (examId) => {
    socket.join(`exam_${examId}_teacher`)
    console.log(`👨‍🏫 Teacher joined monitoring: exam_${examId}`)
  })

  // Cheating Alert (Student -> Server -> Teacher)
  socket.on("cheating_alert", async (data) => {
    console.log(`⚠️ Alert from ${data.studentName}: ${data.type}`)

    // 1. Update DB Status -> LOCKED
    try {
      await prisma.examSession.update({
        where: { id: Number(data.sessionId) },
        data: { status: "LOCKED" },
      })
    } catch (e) {
      console.error("Failed to update lock status", e)
    }

    // 2. Broadcast to Teacher
    io.to(`exam_${data.examId}_teacher`).emit("student_warning", data)
  })

  // Teacher Unlock All (Teacher -> Server -> Students)
  socket.on("teacher_unlock_all", async (examId) => {
    console.log(`🔓 Teacher requested unlock for Exam: ${examId}`)

    // 1. Update DB Status -> ONGOING (เฉพาะคนที่ Locked)
    try {
      await prisma.examSession.updateMany({
        where: { examId: Number(examId), status: "LOCKED" },
        data: { status: "ONGOING" },
      })
    } catch (e) {
      console.error(e)
    }

    // 2. Broadcast Unlock Signal
    io.to(`exam_${examId}`).emit("force_unlock")
  })

  socket.on("disconnect", () => {})
})
