import { Elysia, t } from "elysia"
import { PrismaClient, Role } from "@prisma/client"
import * as bcrypt from "bcryptjs"

const prisma = new PrismaClient()

export const userController = new Elysia({ prefix: "/users" })

  // 1. ดึงรายชื่อผู้ใช้ทั้งหมด (ค้นหาได้)
  .get("/", async ({ query }) => {
    const { role, search } = query

    const whereCondition: any = {}

    if (role) whereCondition.role = role as Role

    if (search) {
      whereCondition.OR = [
        { username: { contains: search } },
        { fullName: { contains: search } },
      ]
    }

    try {
      const users = await prisma.user.findMany({
        where: whereCondition,
        orderBy: { username: "asc" },
        // ไม่ส่ง password กลับไป
        select: {
          id: true,
          username: true,
          fullName: true,
          role: true,
          classRoom: true,
          createdAt: true,
        },
      })
      return users
    } catch (e) {
      return []
    }
  })

  // 2. สร้างผู้ใช้ใหม่ (Create)
  .post(
    "/",
    async ({ body, set }) => {
      const { username, password, fullName, role, classRoom } = body

      // Check duplicate
      const existing = await prisma.user.findUnique({ where: { username } })
      if (existing) {
        set.status = 400
        return "Username already exists"
      }

      const hashedPassword = await bcrypt.hash(password, 10)

      try {
        const newUser = await prisma.user.create({
          data: {
            username,
            password: hashedPassword,
            fullName,
            role: role as Role,
            classRoom: role === "STUDENT" ? classRoom : null,
          },
        })
        return { success: true, id: newUser.id }
      } catch (e) {
        set.status = 500
        return "Failed to create user"
      }
    },
    {
      body: t.Object({
        username: t.String(),
        password: t.String(),
        fullName: t.String(),
        role: t.String(),
        classRoom: t.Optional(t.String()),
      }),
    }
  )

  // 3. แก้ไขข้อมูล (Update)
  .put(
    "/:id",
    async ({ params: { id }, body, set }) => {
      const { fullName, role, classRoom, password } = body
      const userId = Number(id)

      const dataToUpdate: any = { fullName, role: role as Role, classRoom }

      // ถ้ามีการส่ง password มาใหม่ ให้ hash ด้วย (ถ้าส่งว่างมา ไม่ต้องแก้)
      if (password && password.trim() !== "") {
        dataToUpdate.password = await bcrypt.hash(password, 10)
      }

      try {
        await prisma.user.update({
          where: { id: userId },
          data: dataToUpdate,
        })
        return { success: true }
      } catch (e) {
        set.status = 400
        return "Update failed"
      }
    },
    {
      body: t.Object({
        fullName: t.String(),
        role: t.String(),
        classRoom: t.Optional(t.String()),
        password: t.Optional(t.String()),
      }),
    }
  )

  // 4. ลบผู้ใช้ (Delete)
  .delete("/:id", async ({ params: { id }, set }) => {
    try {
      await prisma.user.delete({ where: { id: Number(id) } })
      return { success: true }
    } catch (e) {
      set.status = 400
      return "Delete failed"
    }
  })

  // 5. นำเข้าจาก Excel (Bulk Import)
  .post(
    "/bulk",
    async ({ body, set }) => {
      const { users } = body

      try {
        // Hash Password ล่วงหน้า (Parallel)
        const usersWithHash = await Promise.all(
          users.map(async (u: any) => ({
            username: String(u.username),
            password: await bcrypt.hash(String(u.password), 10),
            fullName: u.fullName,
            role: (u.role || "STUDENT") as Role,
            classRoom: u.classRoom || null,
          }))
        )

        // ใช้ createMany เพื่อความเร็ว (Prisma v6 รองรับ createMany แล้ว)
        await prisma.user.createMany({
          data: usersWithHash,
          skipDuplicates: true, // ถ้า username ซ้ำให้ข้ามไป
        })

        return { success: true, count: users.length }
      } catch (e) {
        console.error(e)
        set.status = 500
        return "Import failed"
      }
    },
    {
      body: t.Object({
        users: t.Array(
          t.Object({
            username: t.Any(), // รับ Any เพราะบางที Excel อ่านมาเป็น number
            password: t.Any(),
            fullName: t.String(),
            role: t.Optional(t.String()),
            classRoom: t.Optional(t.String()),
          })
        ),
      }),
    }
  )
