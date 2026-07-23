-- 端末専用 (クイック公開管理) プレイリストを通常のプレイリストと区別するフラグ。
-- 既存の「自動公開: <端末名>」命名規約のものは全て端末専用とみなす。
ALTER TABLE "Playlist" ADD COLUMN "deviceLocal" BOOLEAN NOT NULL DEFAULT false;

UPDATE "Playlist" SET "deviceLocal" = true WHERE "name" LIKE '自動公開: %';
