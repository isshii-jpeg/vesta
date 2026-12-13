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
