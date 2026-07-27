-- 端末が自己申告する実行時状態。
-- 「サーバが配信したつもりの内容」と「端末が実際に握っている内容」を突き合わせる。
-- これが無いと、端末が古い config のまま無言で回り続けても管理画面から検知できない。
ALTER TABLE "Player" ADD COLUMN "clientPlaylistId" TEXT;
ALTER TABLE "Player" ADD COLUMN "clientFingerprint" TEXT;
ALTER TABLE "Player" ADD COLUMN "clientItemCount" INTEGER;
ALTER TABLE "Player" ADD COLUMN "clientConfigOkAt" TIMESTAMP(3);

-- クイック公開が手動プレイリストから分岐して端末専用リストを作ったときの分岐元。
-- 分岐は端末の割当を差し替えるため、元リストを編集しても端末に届かなくなる。
ALTER TABLE "Playlist" ADD COLUMN "forkedFromPlaylistId" TEXT;

CREATE INDEX "Playlist_forkedFromPlaylistId_idx" ON "Playlist"("forkedFromPlaylistId");

ALTER TABLE "Playlist" ADD CONSTRAINT "Playlist_forkedFromPlaylistId_fkey"
  FOREIGN KEY ("forkedFromPlaylistId") REFERENCES "Playlist"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
