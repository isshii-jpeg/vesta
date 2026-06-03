-- AlterTable
ALTER TABLE "Player" ADD COLUMN     "activeScheduleJson" JSONB NOT NULL DEFAULT '{}';
