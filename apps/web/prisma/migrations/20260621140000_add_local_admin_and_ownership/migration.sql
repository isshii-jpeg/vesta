-- AlterEnum
ALTER TYPE "UserRole" ADD VALUE 'LOCAL_ADMIN';

-- AlterTable: Player ownership
ALTER TABLE "Player" ADD COLUMN     "createdById" TEXT;

-- AlterTable: Ad ownership
ALTER TABLE "Ad" ADD COLUMN     "createdById" TEXT;

-- AddForeignKey
ALTER TABLE "Player" ADD CONSTRAINT "Player_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ad" ADD CONSTRAINT "Ad_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateIndex
CREATE INDEX "Player_createdById_idx" ON "Player"("createdById");

-- CreateIndex
CREATE INDEX "Ad_createdById_idx" ON "Ad"("createdById");
