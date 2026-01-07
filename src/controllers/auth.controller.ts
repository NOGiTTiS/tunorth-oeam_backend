// backend/src/controllers/auth.controller.ts
import { Elysia, t } from "elysia"
import { PrismaClient } from "@prisma/client"
import * as bcrypt from "bcryptjs"
import * as jwt from "jsonwebtoken"

const prisma = new PrismaClient()
const JWT_SECRET = process.env.JWT_SECRET || "secret"

export const authController = new Elysia({ prefix: "/auth" })

  // POST /auth/login
  .post(
    "/login",
    async ({ body, set }) => {
      const { username, password } = body

      // 1. Find user
      const user = await prisma.user.findUnique({
        where: { username },
      })

      if (!user) {
        set.status = 401
        return { error: "User not found" }
      }

      // 2. Verify password
      const isValid = await bcrypt.compare(password, user.password)
      if (!isValid) {
        set.status = 401
        return { error: "Invalid password" }
      }

      // 3. Generate Token
      const token = jwt.sign(
        { userId: user.id, role: user.role, username: user.username },
        JWT_SECRET,
        { expiresIn: "1d" }
      )

      // 4. Return info (exclude password)
      return {
        token,
        user: {
          id: user.id,
          username: user.username,
          fullName: user.fullName,
          role: user.role,
          classRoom: user.classRoom,
        },
      }
    },
    {
      body: t.Object({
        username: t.String(),
        password: t.String(),
      }),
    }
  )

  // GET /auth/me (Check Token)
  .get("/me", async ({ headers, set }) => {
    const authHeader = headers["authorization"]
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      set.status = 401
      return { error: "Unauthorized" }
    }

    const token = authHeader.split(" ")[1]
    try {
      const decoded = jwt.verify(token, JWT_SECRET) as any
      const user = await prisma.user.findUnique({
        where: { id: decoded.userId },
        select: {
          id: true,
          username: true,
          fullName: true,
          role: true,
          classRoom: true,
        },
      })
      return { user }
    } catch (err) {
      set.status = 401
      return { error: "Invalid Token" }
    }
  })
