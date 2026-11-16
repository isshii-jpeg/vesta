-- 営業時間内の停止通知 (lib/player-down-alert.ts) の検知状態。
-- 通知先メールアドレス等の設定は AppSetting ('alerts.playerDown') に持つ。
ALTER TABLE "Player" ADD COLUMN "downSince" TIMESTAMP(3);
ALTER TABLE "Player" ADD COLUMN "downKind" TEXT;
ALTER TABLE "Player" ADD COLUMN "downAlertSentAt" TIMESTAMP(3);
ALTER TABLE "Player" ADD COLUMN "downAlertExcluded" BOOLEAN NOT NULL DEFAULT false;
