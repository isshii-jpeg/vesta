-- 長尺動画: ファイルサイズ・解析状態・CM 候補・手動 CM 位置・再生側の音量補正
ALTER TABLE "Ad" ADD COLUMN "sizeBytes" DOUBLE PRECISION;
ALTER TABLE "Ad" ADD COLUMN "mediaAnalyzedAt" TIMESTAMP(3);
ALTER TABLE "Ad" ADD COLUMN "mediaAnalysisStartedAt" TIMESTAMP(3);
ALTER TABLE "Ad" ADD COLUMN "mediaAnalysisAttempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Ad" ADD COLUMN "mediaAnalysisError" TEXT;
ALTER TABLE "Ad" ADD COLUMN "breakCandidatesJson" JSONB;
ALTER TABLE "Ad" ADD COLUMN "adBreaksOverrideJson" JSONB;
ALTER TABLE "Ad" ADD COLUMN "playbackGainDb" DOUBLE PRECISION;

-- 端末の詳細状態 (画面 ON/OFF・起動時刻など)
ALTER TABLE "Player" ADD COLUMN "clientStateJson" JSONB;
ALTER TABLE "Player" ADD COLUMN "clientStateAt" TIMESTAMP(3);
ALTER TABLE "Player" ADD COLUMN "clientBootedAt" TIMESTAMP(3);

-- 稼働履歴 (オフライン区間・アプリ起動)
CREATE TYPE "PlayerUptimeEventType" AS ENUM ('OFFLINE', 'APP_START');

CREATE TABLE "PlayerUptimeEvent" (
    "id" TEXT NOT NULL,
    "playerId" TEXT NOT NULL,
    "type" "PlayerUptimeEventType" NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PlayerUptimeEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PlayerUptimeEvent_playerId_startedAt_idx" ON "PlayerUptimeEvent"("playerId", "startedAt" DESC);

ALTER TABLE "PlayerUptimeEvent" ADD CONSTRAINT "PlayerUptimeEvent_playerId_fkey"
  FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 既存テーブルと同様に RLS を有効化 (PostgREST 経由の直アクセスを塞ぐ。Prisma は service role)
ALTER TABLE "PlayerUptimeEvent" ENABLE ROW LEVEL SECURITY;

-- 監査ログ: 長尺動画の CM 位置の変更
ALTER TYPE "AuditAction" ADD VALUE 'AD_BREAKS_CHANGED';
