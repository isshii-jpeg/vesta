-- 「今日のレポート」メール設定 + プレイリスト変更の監査アクション
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'PLAYLIST_ITEM_CHANGED';

ALTER TABLE "User" ADD COLUMN "dailyReportEnabled" BOOLEAN NOT NULL DEFAULT false;
