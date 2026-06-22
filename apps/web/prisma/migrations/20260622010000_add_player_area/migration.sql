-- AlterTable
ALTER TABLE "Player" ADD COLUMN "area" TEXT;

-- CreateIndex
CREATE INDEX "Player_area_idx" ON "Player"("area");
