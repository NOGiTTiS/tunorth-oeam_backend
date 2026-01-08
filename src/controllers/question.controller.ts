import { Elysia, t } from "elysia"
import { PrismaClient, QuestionType } from "@prisma/client"

const prisma = new PrismaClient()

export const questionController = new Elysia({ prefix: "/questions" })

  // เพิ่มโจทย์ใหม่
  .post(
    "/",
    async ({ body, set }) => {
      // <--- รับ set มาใช้
      const { examId, questionText, questionType, score, choices, imageUrl } =
        body

      try {
        const question = await prisma.question.create({
          data: {
            examId,
            questionText,
            imageUrl,
            questionType: questionType as QuestionType,
            score,
            choices: {
              create: choices.map((c: any) => ({
                choiceText: c.text,
                imageUrl: c.imageUrl,
                isCorrect: c.isCorrect,
              })),
            },
          },
          include: { choices: true },
        })
        return question
      } catch (e) {
        console.error(e)
        set.status = 400 // <--- Set error status
        return "Failed to create question"
      }
    },
    {
      body: t.Object({
        examId: t.Number(),
        questionText: t.String(),
        imageUrl: t.Optional(t.String()),
        questionType: t.String(),
        score: t.Number(),
        choices: t.Array(
          t.Object({
            text: t.String(),
            imageUrl: t.Optional(t.String()),
            isCorrect: t.Boolean(),
          })
        ),
      }),
    }
  )

  // ลบโจทย์
  .delete("/:id", async ({ params: { id } }) => {
    await prisma.question.delete({ where: { id: Number(id) } })
    return { success: true }
  })

  // [NEW] นำเข้าโจทย์จำนวนมาก (Bulk Import)
  .post(
    "/bulk",
    async ({ body, set }) => {
      const { examId, questions } = body

      try {
        // ใช้ Transaction เพื่อความปลอดภัย (เข้าครบทุกข้อ หรือไม่เข้าเลย)
        await prisma.$transaction(
          questions.map((q: any) =>
            prisma.question.create({
              data: {
                examId,
                questionText: q.questionText,
                questionType: "MCQ", // เบื้องต้นรองรับ MCQ ก่อน
                score: q.score || 1,
                choices: {
                  create: q.choices.map((c: any) => ({
                    choiceText: c.text,
                    isCorrect: c.isCorrect,
                  })),
                },
              },
            })
          )
        )
        return { success: true, count: questions.length }
      } catch (e) {
        console.error(e)
        set.status = 400
        return "Import failed"
      }
    },
    {
      body: t.Object({
        examId: t.Number(),
        questions: t.Array(
          t.Object({
            questionText: t.String(),
            score: t.Optional(t.Number()), // score เป็น Optional ก็ได้ หรือ Number ก็ได้
            choices: t.Array(
              t.Object({
                text: t.String(), // ต้องชื่อ "text" ตรงกับ Frontend
                isCorrect: t.Boolean(),
              })
            ),
          })
        ),
      }),
    }
  )

  // [NEW] แก้ไขโจทย์ (Update Question)
  .put(
    "/:id",
    async ({ params: { id }, body, set }) => {
      const { questionText, score, imageUrl, choices } = body
      const qId = Number(id)

      try {
        await prisma.$transaction(async (tx) => {
          // 1. อัปเดตโจทย์
          await tx.question.update({
            where: { id: qId },
            data: { questionText, score, imageUrl },
          })

          // 2. จัดการตัวเลือก (ฉลาดขึ้น: ลบของเก่าทิ้งแล้วสร้างใหม่ หรือ Update ทีละตัว)
          // วิธีที่ง่ายและปลอดภัยสุดสำหรับ Logic นี้คือ:
          // "ถ้าจำนวน Choice เท่าเดิม ให้ Update, ถ้าไม่เท่า หรือ ID หาย ให้ลบแล้วสร้างใหม่"

          // แต่เพื่อความชัวร์ ผมแนะนำวิธี "Delete All & Re-create" สำหรับ Choices
          // (เพราะ ID ของ Choice ไม่ได้ถูกใช้อ้างอิงที่ไหนนอกจากตอนตรวจคำตอบ ซึ่งเปลี่ยนใหม่ได้)

          // 2.1 ลบ Choice เก่าทั้งหมดของข้อนี้
          await tx.choice.deleteMany({
            where: { questionId: qId },
          })

          // 2.2 สร้าง Choice ใหม่ทั้งหมด (รวมถึงรูปภาพและสถานะถูกผิด)
          await tx.choice.createMany({
            data: choices.map((c: any) => ({
              questionId: qId,
              choiceText: c.text,
              imageUrl: c.imageUrl,
              isCorrect: c.isCorrect,
            })),
          })
        })

        return { success: true }
      } catch (e: any) {
        console.error("Update Error:", e)
        set.status = 400
        return "Update failed: " + e.message
      }
    },
    {
      body: t.Object({
        questionText: t.String(),
        score: t.Number(),
        imageUrl: t.Optional(t.String()),
        choices: t.Array(
          t.Object({
            id: t.Optional(t.Number()), // เปลี่ยนเป็น Optional
            text: t.String(),
            imageUrl: t.Optional(t.String()),
            isCorrect: t.Boolean(),
          })
        ),
      }),
    }
  )
