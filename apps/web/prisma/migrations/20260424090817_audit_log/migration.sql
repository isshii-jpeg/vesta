-- CreateEnum
CREATE TYPE "AuditAction" AS ENUM ('LOGIN', 'LOGOUT', 'AD_APPROVED', 'AD_REJECTED', 'ADVERTISER_INVITED', 'ADVERTISER_CREATED', 'ADMIN_CREATED', 'ADMIN_DELETED', 'PLAYER_CREATED', 'PLAYER_DELETED', 'PLAYER_API_KEY_ROTATED', 'AUDIENCE_VIEWED', 'AUDIENCE_EXPORTED');

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT,
    "userEmail" TEXT,
    "orgId" TEXT,
    "action" "AuditAction" NOT NULL,
    "targetKind" TEXT,
    "targetId" TEXT,
    "metaJson" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AuditLog_occurredAt_idx" ON "AuditLog"("occurredAt");

-- CreateIndex
CREATE INDEX "AuditLog_userId_idx" ON "AuditLog"("userId");

-- CreateIndex
CREATE INDEX "AuditLog_action_idx" ON "AuditLog"("action");
