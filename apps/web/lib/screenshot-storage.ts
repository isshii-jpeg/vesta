// 端末スクリーンショット用のストレージ操作。
//
// バケット: 'screenshots' (private, 1MB 上限)
// パス規約: screenshots/{playerId}/latest.jpg (常に最新を上書き)
//
// 履歴も持ちたいケースが将来出たら、{playerId}/{yyyymmdd}/{HHMMSS}.jpg のような
// パスにフォールバックするオプションを追加する。

import { createAdminClient } from '@/lib/supabase/admin';

export const SCREENSHOT_BUCKET = 'screenshots';

let ensured = false;

// 初回呼出時にバケットを作成する (idempotent)。dev/prod ともに seed なしで動かせるよう
// 1 プロセスにつき 1 回だけ check + create を実行する。
export async function ensureScreenshotBucket(): Promise<void> {
  if (ensured) return;
  const supabase = createAdminClient();
  const { data: buckets, error } = await supabase.storage.listBuckets();
  if (error) {
    // network 等の一時エラーなら次回再試行
    return;
  }
  if (!buckets?.some((b) => b.name === SCREENSHOT_BUCKET)) {
    const { error: cErr } = await supabase.storage.createBucket(SCREENSHOT_BUCKET, {
      public: false,
      fileSizeLimit: 1024 * 1024, // 1MB
      allowedMimeTypes: ['image/jpeg'],
    });
    if (cErr && !cErr.message.toLowerCase().includes('already exists')) {
      console.warn('[ensureScreenshotBucket] createBucket failed:', cErr.message);
      return;
    }
  }
  ensured = true;
}

export function latestScreenshotPath(playerId: string): string {
  return `${playerId}/latest.jpg`;
}

export async function uploadLatestScreenshot(
  playerId: string,
  jpegBytes: Uint8Array,
): Promise<void> {
  await ensureScreenshotBucket();
  const supabase = createAdminClient();
  const { error } = await supabase.storage
    .from(SCREENSHOT_BUCKET)
    .upload(latestScreenshotPath(playerId), jpegBytes, {
      contentType: 'image/jpeg',
      upsert: true,
      cacheControl: 'no-cache', // 管理画面が常に最新を欲しがる
    });
  if (error) throw new Error(`screenshot upload failed: ${error.message}`);
}

// 管理画面で表示するための短命 (60秒) の署名 URL
export async function signLatestScreenshot(
  playerId: string,
  expiresSec = 60,
): Promise<string | null> {
  const supabase = createAdminClient();
  const { data, error } = await supabase.storage
    .from(SCREENSHOT_BUCKET)
    .createSignedUrl(latestScreenshotPath(playerId), expiresSec);
  if (error || !data) return null;
  return data.signedUrl;
}
