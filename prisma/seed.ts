// backend/prisma/seed.ts
import { PrismaClient, Role } from '@prisma/client'
import * as bcrypt from 'bcryptjs'

const prisma = new PrismaClient()

async function main() {
  const password = await bcrypt.hash('123456', 10)

  // Create Admin
  const admin = await prisma.user.upsert({
    where: { username: 'admin01' },
    update: {},
    create: {
      username: 'admin01',
      password: password,
      role: Role.ADMIN,
      fullName: 'System Administrator',
    },
  })

  // Create Teacher
  const teacher = await prisma.user.upsert({
    where: { username: 'teacher01' },
    update: {},
    create: {
      username: 'teacher01',
      password: password,
      role: Role.TEACHER,
      fullName: 'Teacher Somsri',
    },
  })

  // Create Student
  const student = await prisma.user.upsert({
    where: { username: '66001' },
    update: {},
    create: {
      username: '66001',
      password: password,
      role: Role.STUDENT,
      fullName: 'Somchai Student',
      classRoom: '6/1',
    },
  })

  console.log({ admin, teacher, student })
}

main()
  .then(async () => {
    await prisma.$disconnect()
  })
  .catch(async (e) => {
    console.error(e)
    await prisma.$disconnect()
    process.exit(1)
  })