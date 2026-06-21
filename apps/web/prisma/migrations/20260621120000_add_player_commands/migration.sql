-- CreateEnum
CREATE TYPE "PlayerCommandType" AS ENUM ('RELOAD', 'FORCE_CONFIG_REFRESH', 'CLEAR_CACHE', 'RESET_PLAYBACK', 'EVAL_JS');

-- CreateEnum
CREATE TYPE "PlayerCommandStatus" AS ENUM ('PENDING', 'ACKED', 'DONE', 'FAILED', 'EXPIRED');

-- AlterEnum: AuditAction に新規 action を追加
ALTER TYPE "AuditAction" ADD VALUE 'PLAYER_COMMAND_ISSUED';
ALTER TYPE "AuditAction" ADD VALUE 'PLAYER_JS_EXECUTED';

-- CreateTable
CREATE TABLE "PlayerCommand" (
    "id" TEXT NOT NULL,
    "playerId" TEXT NOT NULL,
    "type" "PlayerCommandType" NOT NULL,
    "payloadJson" JSONB NOT NULL DEFAULT '{}',
    "issuedById" TEXT,
    "issuedByEmail" TEXT,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ackedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "status" "PlayerCommandStatus" NOT NULL DEFAULT 'PENDING',
    "resultJson" JSONB,

    CONSTRAINT "PlayerCommand_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PlayerCommand_playerId_status_idx" ON "PlayerCommand"("playerId", "status");

-- CreateIndex
CREATE INDEX "PlayerCommand_issuedAt_idx" ON "PlayerCommand"("issuedAt" DESC);

-- AddForeignKey
ALTER TABLE "PlayerCommand" ADD CONSTRAINT "PlayerCommand_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;
