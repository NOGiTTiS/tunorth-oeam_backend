FROM oven/bun:1 AS base
WORKDIR /app

# Install Dependencies
# [แก้ตรงนี้] เปลี่ยนจาก bun.lockb เป็น bun.lock
COPY package.json bun.lock ./
COPY prisma ./prisma
RUN bun install --frozen-lockfile

# Generate Prisma Client
RUN bun x prisma generate

# Copy Source Code
COPY . .

EXPOSE 8000
EXPOSE 8001

CMD ["bun", "run", "src/index.ts"]