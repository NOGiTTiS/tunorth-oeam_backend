import { Elysia, t } from "elysia"
import { PrismaClient, QuestionType } from "@prisma/client"

const prisma = new PrismaClient()

export const questionController = new Elysia({ prefix: "/questions" })

  // เพิ่มโจทย์ใหม่
  .post(
    "/",
    async ({ body, set }) => {
      // <--- รับ set มาใช้
      const { examId, questionText, questionType, score, choices } = body

      try {
        const question = await prisma.question.create({
          data: {
            examId,
            questionText,
            questionType: questionType as QuestionType,
            score,
            choices: {
              create: choices.map((c: any) => ({
                choiceText: c.text,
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
        questionType: t.String(),
        score: t.Number(),
        choices: t.Array(
          t.Object({
            text: t.String(),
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
            score: t.Optional(t.Number()),
            choices: t.Array(
              t.Object({
                text: t.String(),
                isCorrect: t.Boolean(),
              })
            ),
          })
        ),
      }),
    }
  )
