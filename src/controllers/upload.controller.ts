import { Elysia, t } from "elysia";
import { staticPlugin } from "@elysiajs/static";
import { v4 as uuidv4 } from "uuid"; // ต้อง bun add uuid @types/uuid ด้วย หรือใช้ Date.now() ก็ได้

export const uploadController = new Elysia()
    // 1. เปิดให้เข้าถึงไฟล์ใน folder public (เพื่อให้ Frontend ดึงรูปได้)
    .use(staticPlugin({
        assets: "public",
        prefix: "/public"
    }))

    // 2. API Upload File
    .post("/upload", async ({ body, set }) => {
        const file = body.file as File;

        if (!file) {
            set.status = 400;
            return "No file uploaded";
        }

        // ตรวจสอบประเภทไฟล์ (กันคนอัพไฟล์แปลกๆ)
        if (!file.type.startsWith("image/")) {
            set.status = 400;
            return "Only images are allowed";
        }

        // สร้างชื่อไฟล์ใหม่ (uuid หรือ timestamp)
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        const extension = file.name.split('.').pop();
        const filename = `${uniqueSuffix}.${extension}`;
        const path = `public/uploads/${filename}`;

        // บันทึกไฟล์ด้วย Bun API (เร็วมาก)
        await Bun.write(path, file);

        // คืนค่า URL กลับไป (เช่น http://localhost:8000/public/uploads/xxx.jpg)
        // *หมายเหตุ: ใน Production ควรใส่ Domain จริง หรือใช้ Relative Path
        return { 
            url: `http://localhost:8000/${path}`,
            filename 
        };
    }, {
        body: t.Object({
            file: t.File()
        })
    });