// 素材ファイルの上限と「長尺動画」の境界。画面 (クライアント) とサーバの両方から import する。

// アップロード上限。R2 の 1 リクエスト PUT は 5GiB 弱まで (管理画面は大きいファイルを分割で送る)。
// Supabase Storage を使うとき (R2 未設定のローカル開発) は、Storage 設定 (プロジェクト全体の上限) と
// bucket "ads" の fileSizeLimit の両方をこれ以上にしておく必要がある (prisma/seed.ts)。
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024 * 1024; // 4GB

// これより大きいファイルは、管理画面から分割アップロードする (R2 のとき。lib/media-storage.ts)
export const MULTIPART_THRESHOLD_BYTES = 100 * 1024 * 1024;

// 素材 1 本の尺の上限 (秒)。60 分動画を余裕を持って通すため 4 時間。
export const MAX_DURATION_SEC = 4 * 60 * 60;

// これを超える動画は「長尺」扱い:
//   - 端末はダウンロード完了を待たずにストリーミング再生し、裏でキャッシュする
//   - 音量はファイルを書き換えず、解析した値で再生側の音量を下げる
//   - 自然な切れ目を解析して、運営広告をミッドロールで入れられる
// 従来の上限 (600 秒 / 200MB) をそのまま境界にして、既存素材の扱いは変えない。
export const LONG_VIDEO_MIN_SEC = 600;
export const LONG_VIDEO_MIN_BYTES = 200 * 1024 * 1024;

export function isLongVideo(ad: {
  mediaType: string;
  durationSec: number;
  sizeBytes?: number | null;
}): boolean {
  if (ad.mediaType !== 'VIDEO') return false;
  if (ad.durationSec > LONG_VIDEO_MIN_SEC) return true;
  return ad.sizeBytes != null && Number(ad.sizeBytes) > LONG_VIDEO_MIN_BYTES;
}

// 1:02:03 / 4:05
export function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return `${h > 0 ? `${h}:` : ''}${mm}:${String(r).padStart(2, '0')}`;
}

// "1:02:03" / "62:03" / "3723" / "12分30秒" → 秒。読めなければ null。
export function parseDuration(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  const jp = t.match(/^(?:(\d+)時間)?(?:(\d+)分)?(?:(\d+(?:\.\d+)?)秒)?$/);
  if (jp && (jp[1] || jp[2] || jp[3])) {
    return Number(jp[1] ?? 0) * 3600 + Number(jp[2] ?? 0) * 60 + Number(jp[3] ?? 0);
  }
  if (/^\d+(\.\d+)?$/.test(t)) return Number(t);
  const parts = t.split(':');
  if (parts.length < 2 || parts.length > 3 || parts.some((p) => !/^\d+(\.\d+)?$/.test(p))) return null;
  return parts.reduce((acc, p) => acc * 60 + Number(p), 0);
}

export function formatBytes(n: number): string {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(2)}GB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(0)}MB`;
  return `${Math.max(1, Math.round(n / 1024))}KB`;
}
