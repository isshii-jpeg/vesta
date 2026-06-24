-- AlterTable
ALTER TABLE "Ad"
    ADD COLUMN "audioNormalized" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "audioNormalizedAt" TIMESTAMP(3),
    ADD COLUMN "audioProcessingStartedAt" TIMESTAMP(3),
    ADD COLUMN "measuredLufs" DOUBLE PRECISION;

-- CreateIndex
CREATE INDEX "Ad_audioNormalized_mediaType_idx" ON "Ad"("audioNormalized", "mediaType");
