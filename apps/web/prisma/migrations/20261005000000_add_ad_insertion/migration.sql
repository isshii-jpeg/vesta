-- 運営広告の挿入 (ローカル管理者のコンテンツの合間に運営側の広告を差し込む)
--
-- 既存行はすべて「除外なし・上書きなし」で整合する。頻度ルール本体は AppSetting
-- ('adInsertion.rules') に持ち、既定は無効なので、このマイグレーションだけでは
-- どの端末の配信内容も変わらない。

-- AlterEnum
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'AD_INSERTION_CHANGED';

-- AlterTable
ALTER TABLE "User" ADD COLUMN "adFreeContract" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Player" ADD COLUMN "adInsertionExcluded" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Player" ADD COLUMN "adInsertionOverrideJson" JSONB NOT NULL DEFAULT '{}';

-- CreateTable
CREATE TABLE "InsertionAd" (
    "id" TEXT NOT NULL,
    "adId" TEXT NOT NULL,
    "weight" INTEGER NOT NULL DEFAULT 1,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "tiers" "PlayerTier"[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InsertionAd_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "InsertionAd_adId_key" ON "InsertionAd"("adId");
CREATE INDEX "InsertionAd_enabled_idx" ON "InsertionAd"("enabled");

-- AddForeignKey
ALTER TABLE "InsertionAd" ADD CONSTRAINT "InsertionAd_adId_fkey" FOREIGN KEY ("adId") REFERENCES "Ad"("id") ON DELETE CASCADE ON UPDATE CASCADE;
