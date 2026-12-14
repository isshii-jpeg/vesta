-- 登録されていない APIキーで来た端末の記録 (管理画面からその端末のキーとして登録できる)
CREATE TABLE "UnknownPlayerKey" (
    "keyHash" TEXT NOT NULL,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "hits" INTEGER NOT NULL DEFAULT 1,
    "ip" TEXT,
    "city" TEXT,
    "userAgent" TEXT,

    CONSTRAINT "UnknownPlayerKey_pkey" PRIMARY KEY ("keyHash")
);

CREATE INDEX "UnknownPlayerKey_lastSeenAt_idx" ON "UnknownPlayerKey"("lastSeenAt");
