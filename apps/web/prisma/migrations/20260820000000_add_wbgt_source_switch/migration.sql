-- WBGT データ取得元の切替 (環境省 ⇄ 日本気象協会「東京暑さマップ」)
--
-- 既存行はすべて環境省由来なので default 'MOE' でそのまま整合する。

-- CreateEnum
CREATE TYPE "WbgtSource" AS ENUM ('MOE', 'JWA_TOKYO');

-- AlterEnum
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'WBGT_SOURCE_CHANGED';

-- AlterTable
ALTER TABLE "WbgtSample" ADD COLUMN "source" "WbgtSource" NOT NULL DEFAULT 'MOE';
ALTER TABLE "WbgtSpot"   ADD COLUMN "source" "WbgtSource" NOT NULL DEFAULT 'MOE';

-- CreateIndex
CREATE INDEX "WbgtSample_source_prefCd_measuredAt_idx" ON "WbgtSample"("source", "prefCd", "measuredAt" DESC);
CREATE INDEX "WbgtSpot_source_prefectureName_idx" ON "WbgtSpot"("source", "prefectureName");

-- CreateTable
CREATE TABLE "AppSetting" (
    "key" TEXT NOT NULL,
    "valueJson" JSONB NOT NULL DEFAULT '{}',
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedById" TEXT,
    "updatedByEmail" TEXT,

    CONSTRAINT "AppSetting_pkey" PRIMARY KEY ("key")
);
