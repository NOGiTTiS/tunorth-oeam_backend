-- AlterTable
ALTER TABLE `exams` ADD COLUMN `is_random_choice` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `is_random_question` BOOLEAN NOT NULL DEFAULT false;
