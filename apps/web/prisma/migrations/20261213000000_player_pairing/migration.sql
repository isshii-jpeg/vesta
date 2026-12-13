-- 端末ペアリング (セットアップ画面の 6 桁コードで APIキーを受け渡す)
CREATE TABLE "PlayerPairing" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "pollSecretHash" TEXT NOT NULL,
    "playerId" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlayerPairing_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PlayerPairing_code_key" ON "PlayerPairing"("code");
CREATE UNIQUE INDEX "PlayerPairing_pollSecretHash_key" ON "PlayerPairing"("pollSecretHash");
CREATE INDEX "PlayerPairing_expiresAt_idx" ON "PlayerPairing"("expiresAt");

ALTER TABLE "PlayerPairing" ADD CONSTRAINT "PlayerPairing_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 事前発行のセットアップコード (応急用: 現地が好きなときに入力できる)
CREATE TABLE "PlayerSetupCode" (
    "id" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "playerId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlayerSetupCode_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PlayerSetupCode_codeHash_key" ON "PlayerSetupCode"("codeHash");
CREATE INDEX "PlayerSetupCode_playerId_idx" ON "PlayerSetupCode"("playerId");

ALTER TABLE "PlayerSetupCode" ADD CONSTRAINT "PlayerSetupCode_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "PlayerSetupFailure" (
    "id" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlayerSetupFailure_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PlayerSetupFailure_at_idx" ON "PlayerSetupFailure"("at");
