-- AlterTable
ALTER TABLE "Player" ADD COLUMN     "wbgtConfigJson" JSONB NOT NULL DEFAULT '{}';

-- CreateTable
CREATE TABLE "WbgtSample" (
    "wbgtNo" INTEGER NOT NULL,
    "measuredAt" TIMESTAMP(3) NOT NULL,
    "prefCd" INTEGER NOT NULL,
    "wbgtC" DOUBLE PRECISION NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WbgtSample_pkey" PRIMARY KEY ("wbgtNo","measuredAt")
);

-- CreateIndex
CREATE INDEX "WbgtSample_prefCd_measuredAt_idx" ON "WbgtSample"("prefCd", "measuredAt" DESC);
