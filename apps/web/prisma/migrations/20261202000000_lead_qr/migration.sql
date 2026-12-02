-- 広告主募集の QR と申し込みフォーム (lib/lead-qr.ts)
-- CreateEnum
CREATE TYPE "LeadSubmissionStatus" AS ENUM ('NEW', 'CONTACTED', 'WON', 'LOST');

-- AlterEnum
ALTER TYPE "AuditAction" ADD VALUE 'LEAD_QR_CHANGED';

-- CreateTable
CREATE TABLE "LeadForm" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "fieldsJson" JSONB NOT NULL DEFAULT '[]',
    "submitLabel" TEXT NOT NULL DEFAULT '送信する',
    "thanksMessage" TEXT NOT NULL DEFAULT 'お申し込みありがとうございます。担当者より 2 営業日以内にご連絡します。',
    "isOpen" BOOLEAN NOT NULL DEFAULT true,
    "notifyEmails" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeadForm_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeadQr" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "placement" TEXT NOT NULL DEFAULT '',
    "playerId" TEXT,
    "formId" TEXT,
    "targetUrl" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeadQr_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeadQrScan" (
    "id" TEXT NOT NULL,
    "qrId" TEXT NOT NULL,
    "scannedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "visitorId" TEXT NOT NULL,
    "deviceType" TEXT NOT NULL,
    "os" TEXT NOT NULL,
    "browser" TEXT NOT NULL,
    "userAgent" TEXT NOT NULL DEFAULT '',
    "ipHash" TEXT,
    "isBot" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "LeadQrScan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeadSubmission" (
    "id" TEXT NOT NULL,
    "formId" TEXT NOT NULL,
    "qrId" TEXT,
    "scanId" TEXT,
    "dataJson" JSONB NOT NULL DEFAULT '{}',
    "fieldsJson" JSONB NOT NULL DEFAULT '[]',
    "visitorId" TEXT,
    "ipHash" TEXT,
    "deviceType" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "os" TEXT NOT NULL DEFAULT '',
    "browser" TEXT NOT NULL DEFAULT '',
    "status" "LeadSubmissionStatus" NOT NULL DEFAULT 'NEW',
    "memo" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeadSubmission_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LeadForm_slug_key" ON "LeadForm"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "LeadQr_code_key" ON "LeadQr"("code");

-- CreateIndex
CREATE INDEX "LeadQr_formId_idx" ON "LeadQr"("formId");

-- CreateIndex
CREATE INDEX "LeadQrScan_qrId_scannedAt_idx" ON "LeadQrScan"("qrId", "scannedAt");

-- CreateIndex
CREATE INDEX "LeadQrScan_scannedAt_idx" ON "LeadQrScan"("scannedAt");

-- CreateIndex
CREATE INDEX "LeadSubmission_formId_createdAt_idx" ON "LeadSubmission"("formId", "createdAt");

-- CreateIndex
CREATE INDEX "LeadSubmission_qrId_idx" ON "LeadSubmission"("qrId");

-- CreateIndex
CREATE INDEX "LeadSubmission_ipHash_createdAt_idx" ON "LeadSubmission"("ipHash", "createdAt");

-- AddForeignKey
ALTER TABLE "LeadQr" ADD CONSTRAINT "LeadQr_formId_fkey" FOREIGN KEY ("formId") REFERENCES "LeadForm"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadQr" ADD CONSTRAINT "LeadQr_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadQrScan" ADD CONSTRAINT "LeadQrScan_qrId_fkey" FOREIGN KEY ("qrId") REFERENCES "LeadQr"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadSubmission" ADD CONSTRAINT "LeadSubmission_formId_fkey" FOREIGN KEY ("formId") REFERENCES "LeadForm"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadSubmission" ADD CONSTRAINT "LeadSubmission_qrId_fkey" FOREIGN KEY ("qrId") REFERENCES "LeadQr"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadSubmission" ADD CONSTRAINT "LeadSubmission_scanId_fkey" FOREIGN KEY ("scanId") REFERENCES "LeadQrScan"("id") ON DELETE SET NULL ON UPDATE CASCADE;

