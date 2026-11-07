-- CreateEnum
CREATE TYPE "InsertionTargetMode" AS ENUM ('ALL', 'INCLUDE', 'EXCLUDE');

-- AlterTable
ALTER TABLE "InsertionAd" ADD COLUMN "startAt" TIMESTAMP(3),
ADD COLUMN "endAt" TIMESTAMP(3),
ADD COLUMN "targetMode" "InsertionTargetMode" NOT NULL DEFAULT 'ALL',
ADD COLUMN "targetAdminIds" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "AdminApiToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "lastUsedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminApiToken_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AdminApiToken_tokenHash_key" ON "AdminApiToken"("tokenHash");

-- CreateIndex
CREATE INDEX "AdminApiToken_userId_idx" ON "AdminApiToken"("userId");

-- AddForeignKey
ALTER TABLE "AdminApiToken" ADD CONSTRAINT "AdminApiToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Row Level Security
-- 20261025000000_add_admin_mfa_and_rls と同じ方針: ポリシー無しで有効化し、anon / authenticated
-- (PostgREST 経由) からは全行拒否にする。トークン行を直接差し込まれると管理 API を乗っ取られるため必須。
ALTER TABLE public."AdminApiToken" ENABLE ROW LEVEL SECURITY;
