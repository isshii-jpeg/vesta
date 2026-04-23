/*
  Warnings:

  - You are about to drop the `CampaignAd` table. If the table is not empty, all the data it contains will be lost.

*/
-- CreateEnum
CREATE TYPE "CampaignStatus" AS ENUM ('DRAFT', 'ACTIVE', 'PAUSED', 'ENDED');

-- DropForeignKey
ALTER TABLE "CampaignAd" DROP CONSTRAINT "CampaignAd_adId_fkey";

-- DropForeignKey
ALTER TABLE "CampaignAd" DROP CONSTRAINT "CampaignAd_campaignId_fkey";

-- AlterTable
ALTER TABLE "Ad" ADD COLUMN     "campaignId" TEXT;

-- AlterTable
ALTER TABLE "Campaign" ADD COLUMN     "pausedReason" TEXT,
ADD COLUMN     "scheduleJson" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "status" "CampaignStatus" NOT NULL DEFAULT 'DRAFT';

-- DropTable
DROP TABLE "CampaignAd";

-- CreateIndex
CREATE INDEX "Ad_campaignId_idx" ON "Ad"("campaignId");

-- CreateIndex
CREATE INDEX "Campaign_status_idx" ON "Campaign"("status");

-- AddForeignKey
ALTER TABLE "Ad" ADD CONSTRAINT "Ad_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE SET NULL ON UPDATE CASCADE;
