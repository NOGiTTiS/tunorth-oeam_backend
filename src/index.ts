import { Elysia } from "elysia"
import { cors } from "@elysiajs/cors"
import { swagger } from "@elysiajs/swagger"
import { Server } from "socket.io"
import { PrismaClient } from "@prisma/client"
import { authController } from "./controllers/auth.controller"
import { examController } from "./controllers/exam.controller"
import { questionController } from "./controllers/question.controller"
import { takingController } from "./controllers/taking.controller"

// Initialize Prisma
const prisma = new PrismaClient()

const app = new Elysia()
  .use(cors())
  .use(swagger())
  .use(authController)
  .use(examController)
  .use(questionController)
  .use(takingController)
  .get("/", () => "TUNorth-OEAM API is Running 🚀")
  .listen(8000)

console.log(`🦊 Backend running at ${app.server?.hostname}:${app.server?.port}`)

// --- Socket.io Setup (Standalone) ---
const io = new Server({
  cors: {
    origin: process.env.CLIENT_URL || "http://localhost:3000",
    methods: ["GET", "POST"],
  },
})

// เริ่มต้น Socket.io ที่ Port 8001
io.listen(8001)
console.log(`🔌 Socket.io running at port 8001`)

io.on("connection", (socket) => {
  console.log(`🔌 Client connected: ${socket.id}`)

  // Teacher Join
  socket.on("join_teacher_room", (examId) => {
    socket.join(`exam_${examId}_teacher`)
    console.log(`👨‍🏫 Teacher joined monitoring room: exam_${examId}_teacher`)
  })

  // Student Alert (รับแจ้งเตือนการโกง)
  socket.on("cheating_alert", async (data) => {
    console.log(`⚠️ Alert from ${data.studentName}: ${data.type}`)

    // --- 1. เพิ่ม: อัปเดตสถานะใน Database เป็น LOCKED ---
    try {
      await prisma.examSession.update({
        where: { id: Number(data.sessionId) }, // ต้องส่ง sessionId มาด้วย
        data: { status: "LOCKED" },
      })
    } catch (e) {
      console.error("Failed to update lock status", e)
    }
    // -----------------------------------------------

    io.to(`exam_${data.examId}_teacher`).emit("student_warning", data)
  })

  // Teacher Unlock (ครูปลดล็อก)
  socket.on("teacher_unlock_all", async (examId) => {
    console.log(`🔓 Teacher requested unlock for Exam: ${examId}`)

    // --- 2. เพิ่ม: อัปเดตสถานะใน Database กลับเป็น ONGOING ---
    try {
      await prisma.examSession.updateMany({
        where: {
          examId: Number(examId),
          status: "LOCKED", // อัปเดตเฉพาะคนที่ถูกล็อกอยู่
        },
        data: { status: "ONGOING" },
      })
    } catch (e) {
      console.error("Failed to unlock sessions", e)
    }
    // -----------------------------------------------------

    io.to(`exam_${examId}`).emit("force_unlock")
  })

  // Join Exam Room
  socket.on("join_exam_room", (examId) => {
    socket.join(`exam_${examId}`)
    console.log(`Socket ${socket.id} joined exam_${examId}`)
  })

  // Cheating Alert
  socket.on("cheating_alert", (data) => {
    console.log("⚠️ Cheating Alert:", data)
    // แจ้งเตือนไปหาครูในห้องสอบนั้น
    io.to(`exam_${data.examId}_teacher`).emit("student_warning", data)
  })

  socket.on("disconnect", () => {
    console.log(`❌ Client disconnected: ${socket.id}`)
  })
})
