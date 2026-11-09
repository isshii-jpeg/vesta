-- 管理 API トークンの権限 (READ = 閲覧のみ / WRITE = 閲覧 + 変更)。既存トークンは WRITE。
CREATE TYPE "AdminApiTokenScope" AS ENUM ('READ', 'WRITE');

ALTER TABLE "AdminApiToken" ADD COLUMN "scope" "AdminApiTokenScope" NOT NULL DEFAULT 'WRITE';
