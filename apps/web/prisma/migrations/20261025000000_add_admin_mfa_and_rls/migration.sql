-- グローバル管理者の 2段階認証 (メール / 認証アプリ) と、public スキーマの RLS 有効化
--
-- 既存の ADMIN は mfaMethod = NULL のまま入るので、次のアクセスで /auth/mfa の登録画面に送られる。

-- AlterEnum
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'MFA_ENROLLED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'MFA_VERIFIED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'MFA_FAILED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'MFA_RESET';

-- CreateEnum
CREATE TYPE "MfaMethod" AS ENUM ('EMAIL', 'TOTP');

-- AlterTable
ALTER TABLE "User" ADD COLUMN "mfaMethod" "MfaMethod";
ALTER TABLE "User" ADD COLUMN "mfaTotpSecret" TEXT;
ALTER TABLE "User" ADD COLUMN "mfaTotpPendingSecret" TEXT;
ALTER TABLE "User" ADD COLUMN "mfaTotpLastStep" INTEGER;
ALTER TABLE "User" ADD COLUMN "mfaFailedAttempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "User" ADD COLUMN "mfaLockedUntil" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN "mfaEnrolledAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "MfaEmailCode" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MfaEmailCode_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MfaVerifiedSession" (
    "sessionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "verifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MfaVerifiedSession_pkey" PRIMARY KEY ("sessionId")
);

-- CreateIndex
CREATE INDEX "MfaEmailCode_userId_createdAt_idx" ON "MfaEmailCode"("userId", "createdAt");
CREATE INDEX "MfaVerifiedSession_userId_idx" ON "MfaVerifiedSession"("userId");

-- AddForeignKey
ALTER TABLE "MfaEmailCode" ADD CONSTRAINT "MfaEmailCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MfaVerifiedSession" ADD CONSTRAINT "MfaVerifiedSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Row Level Security
--
-- アプリは Prisma (テーブル所有者の postgres ロール) からしか DB を触らないが、Supabase は
-- public スキーマを PostgREST で公開しており、既定では anon / authenticated ロールにも
-- 全権限が付いている。RLS が無いと、ブラウザに埋め込まれた anon キーだけで
-- `PATCH /rest/v1/User?id=eq.<自分> {"role":"ADMIN"}` のような直接書き換えができてしまう。
-- ポリシー無しで RLS を有効にすると anon / authenticated は全行拒否になり、
-- 所有者 (Prisma) は RLS の対象外なので既存の動作は変わらない。
-- 新しいテーブルを作るマイグレーションでも同様に ENABLE ROW LEVEL SECURITY すること。
DO $$
DECLARE
  t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;
END
$$;
