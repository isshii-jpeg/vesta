// 素材の幅・高さ (px) を ffmpeg で読む。画面へのはめ方 (lib/display.ts) の警告と切り取りに使う。
//
// アップロード時は管理画面のブラウザが測って保存する。ここはそれ以外 (既存素材・広告主入稿・
// 測れなかった素材) を cron (/api/cron/media-dimensions) で埋めるためのもの。
// ffmpeg -i はヘッダだけ読んで終わるので、署名 URL をそのまま渡す (ダウンロードしない)。

import { prisma } from './prisma';
import { signMediaUrl } from './media-storage';
import { runFfmpeg } from './media-analysis';
import { suggestTargetOrientation } from './display';

// "Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(tv, bt709), 1920x1080 [SAR 1:1 DAR 16:9], ..."
// "Stream #0:0: Video: png, rgba(pc), 547x365, 25 tbr, ..."
// 縦撮りのスマホ動画は 1920x1080 + 回転メタデータで入っているので、回転を見て入れ替える。
export function parseDimensions(stderr: string): { widthPx: number; heightPx: number } | null {
  const m = stderr.match(/Stream #\d+:\d+[^\n]*?: Video: [^\n]*?(\d{2,5})x(\d{2,5})/);
  if (!m) return null;
  let w = Number(m[1]);
  let h = Number(m[2]);
  const rot =
    stderr.match(/rotate\s*:\s*(-?\d+)/)?.[1] ??
    stderr.match(/rotation of (-?\d+(?:\.\d+)?) degrees/)?.[1];
  if (rot && Math.abs(Math.round(Number(rot))) % 180 === 90) [w, h] = [h, w];
  return w > 0 && h > 0 ? { widthPx: w, heightPx: h } : null;
}

export async function probeDimensions(
  input: string,
  timeoutMs: number,
): Promise<{ widthPx: number; heightPx: number } | null> {
  const run = await runFfmpeg(['-hide_banner', '-i', input], timeoutMs);
  return parseDimensions(run.stderr);
}

// 寸法の無い素材を古い順に少しずつ埋める。取れなくても dimensionsCheckedAt を付けて、毎回やり直さない。
// 初めて寸法が分かった素材は、向き (targetOrientation) が既定の ANY のままなら縦横から決める。
export async function backfillDimensions(opts: { limit: number; deadlineMs: number }): Promise<{
  checked: number;
  filled: number;
}> {
  const ads = await prisma.ad.findMany({
    where: {
      widthPx: null,
      dimensionsCheckedAt: null,
      mediaType: { in: ['IMAGE', 'VIDEO'] },
    },
    orderBy: { createdAt: 'desc' },
    take: opts.limit,
    select: { id: true, mediaUrl: true, targetOrientation: true },
  });
  let filled = 0;
  let checked = 0;
  for (const ad of ads) {
    const left = opts.deadlineMs - Date.now();
    if (left < 5_000) break;
    checked += 1;
    let dims: { widthPx: number; heightPx: number } | null = null;
    try {
      const url = await signMediaUrl(ad.mediaUrl, 10 * 60);
      if (url) dims = await probeDimensions(url, Math.min(20_000, left - 2_000));
    } catch (e) {
      console.error('[media-dimensions] probe failed', { adId: ad.id, error: String(e) });
    }
    await prisma.ad.update({
      where: { id: ad.id },
      data: {
        dimensionsCheckedAt: new Date(),
        ...(dims
          ? {
              ...dims,
              ...(ad.targetOrientation === 'ANY'
                ? { targetOrientation: suggestTargetOrientation(dims.widthPx, dims.heightPx) }
                : {}),
            }
          : {}),
      },
    });
    if (dims) filled += 1;
  }
  return { checked, filled };
}
