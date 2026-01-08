/*
  Warnings:

  - You are about to drop the column `end_datetime` on the `exams` table. All the data in the column will be lost.
  - You are about to drop the column `is_active` on the `exams` table. All the data in the column will be lost.
  - You are about to drop the column `start_datetime` on the `exams` table. All the data in the column will be lost.
  - You are about to drop the column `updated_at` on the `exams` table. All the data in the column will be lost.

*/
-- AlterTable
ALTER TABLE `exams` DROP COLUMN `end_datetime`,
    DROP COLUMN `is_active`,
    DROP COLUMN `start_datetime`,
    DROP COLUMN `updated_at`;

-- CreateTable
CREATE TABLE `exam_schedules` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `exam_id` INTEGER NOT NULL,
    `class_room` VARCHAR(191) NOT NULL,
    `start_time` DATETIME(3) NOT NULL,
    `end_time` DATETIME(3) NOT NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT false,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `exam_schedules` ADD CONSTRAINT `exam_schedules_exam_id_fkey` FOREIGN KEY (`exam_id`) REFERENCES `exams`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
