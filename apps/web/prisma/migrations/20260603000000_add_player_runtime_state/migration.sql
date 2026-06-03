-- AlterTable
ALTER TABLE "Player" ADD COLUMN     "currentAdId" TEXT,
ADD COLUMN     "currentAdStartedAt" TIMESTAMP(3),
ADD COLUMN     "lastError" TEXT;

-- AddForeignKey
ALTER TABLE "Player" ADD CONSTRAINT "Player_currentAdId_fkey" FOREIGN KEY ("currentAdId") REFERENCES "Ad"("id") ON DELETE SET NULL ON UPDATE CASCADE;
