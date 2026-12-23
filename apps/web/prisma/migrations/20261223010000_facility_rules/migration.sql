-- CreateEnum
CREATE TYPE "Daypart" AS ENUM ('ALL', 'MORNING', 'DAY', 'NIGHT');

-- CreateEnum
CREATE TYPE "ScheduleRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AuditAction" ADD VALUE 'SCHEDULE_REQUEST_CHANGED';
ALTER TYPE "AuditAction" ADD VALUE 'EMERGENCY_NOTICE_CHANGED';
ALTER TYPE "AuditAction" ADD VALUE 'SETTINGS_REVERTED';

-- AlterTable
ALTER TABLE "InsertionAd" ADD COLUMN     "dayparts" "Daypart"[] DEFAULT ARRAY[]::"Daypart"[],
ADD COLUMN     "filler" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "PlaylistItem" ADD COLUMN     "daypartWeekday" "Daypart" NOT NULL DEFAULT 'ALL',
ADD COLUMN     "daypartWeekend" "Daypart" NOT NULL DEFAULT 'ALL',
ADD COLUMN     "endAt" TIMESTAMP(3),
ADD COLUMN     "endNoticeSentAt" TIMESTAMP(3),
ADD COLUMN     "startAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "ScheduleChangeRequest" (
    "id" TEXT NOT NULL,
    "playerId" TEXT NOT NULL,
    "requestedById" TEXT NOT NULL,
    "scheduleJson" JSONB NOT NULL,
    "beforeJson" JSONB NOT NULL,
    "note" TEXT,
    "status" "ScheduleRequestStatus" NOT NULL DEFAULT 'PENDING',
    "decidedById" TEXT,
    "decidedByEmail" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ScheduleChangeRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmergencyNotice" (
    "id" TEXT NOT NULL,
    "playerIds" TEXT[],
    "message" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "cancelledAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmergencyNotice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ScheduleChangeRequest_status_createdAt_idx" ON "ScheduleChangeRequest"("status", "createdAt");

-- CreateIndex
CREATE INDEX "ScheduleChangeRequest_playerId_idx" ON "ScheduleChangeRequest"("playerId");

-- CreateIndex
CREATE INDEX "EmergencyNotice_endsAt_idx" ON "EmergencyNotice"("endsAt");

-- AddForeignKey
ALTER TABLE "ScheduleChangeRequest" ADD CONSTRAINT "ScheduleChangeRequest_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScheduleChangeRequest" ADD CONSTRAINT "ScheduleChangeRequest_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmergencyNotice" ADD CONSTRAINT "EmergencyNotice_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

