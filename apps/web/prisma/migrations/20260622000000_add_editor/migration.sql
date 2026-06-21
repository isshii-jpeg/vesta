-- AlterEnum
ALTER TYPE "UserRole" ADD VALUE 'EDITOR';

-- AlterTable: User.parentAdminId
ALTER TABLE "User" ADD COLUMN "parentAdminId" TEXT;

-- AddForeignKey: User.parentAdminId -> User.id
ALTER TABLE "User" ADD CONSTRAINT "User_parentAdminId_fkey" FOREIGN KEY ("parentAdminId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateIndex
CREATE INDEX "User_parentAdminId_idx" ON "User"("parentAdminId");

-- CreateTable
CREATE TABLE "EditorPlayer" (
    "editorUserId" TEXT NOT NULL,
    "playerId" TEXT NOT NULL,
    "invitedById" TEXT NOT NULL,
    "invitedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EditorPlayer_pkey" PRIMARY KEY ("editorUserId","playerId")
);

-- CreateIndex
CREATE INDEX "EditorPlayer_playerId_idx" ON "EditorPlayer"("playerId");

-- CreateIndex
CREATE INDEX "EditorPlayer_invitedById_idx" ON "EditorPlayer"("invitedById");

-- AddForeignKey
ALTER TABLE "EditorPlayer" ADD CONSTRAINT "EditorPlayer_editorUserId_fkey" FOREIGN KEY ("editorUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EditorPlayer" ADD CONSTRAINT "EditorPlayer_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EditorPlayer" ADD CONSTRAINT "EditorPlayer_invitedById_fkey" FOREIGN KEY ("invitedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
