'use client';

import { useEffect, useState } from 'react';

// 5 秒ごとに <img src> を再描画 (キャッシュ無効化のため cb を付与)。
// last-modified ヘッダー / ETag を見て、本当に新しい画像があるときだけ表示更新するのが
// 厳密だが、Server-side で lastScreenshotAt を polling して比較するシンプル版で十分。
const REFRESH_MS = 5_000;

export function ScreenViewerClient({
  playerId,
  initialLastCapturedAt,
}: {
  playerId: string;
  initialLastCapturedAt: string | null;
}) {
  const [cb, setCb] = useState(() => Date.now());
  const [error, setError] = useState(false);
  const [lastCapturedAt, setLastCapturedAt] = useState(initialLastCapturedAt);

  useEffect(() => {
    const t = setInterval(async () => {
      setCb(Date.now());
      // lastScreenshotAt の polling は status の表示用
      try {
        const r = await fetch(`/api/admin/player-screenshot-meta?playerId=${playerId}`, {
          cache: 'no-store',
        });
        if (r.ok) {
          const d = (await r.json()) as { lastScreenshotAt: string | null };
          setLastCapturedAt(d.lastScreenshotAt);
        }
      } catch {
        // 失敗は次の polling で再試行
      }
    }, REFRESH_MS);
    return () => clearInterval(t);
  }, [playerId]);

  const ageSec = lastCapturedAt
    ? Math.max(0, Math.floor((Date.now() - new Date(lastCapturedAt).getTime()) / 1000))
    : null;

  return (
    <div className="space-y-3">
      <div className="overflow-hidden rounded-lg border border-neutral-200 bg-neutral-950">
        {error ? (
          <div className="flex aspect-video items-center justify-center text-sm text-neutral-400">
            まだスクリーンショットが届いていません
          </div>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={`/api/admin/screenshot/${playerId}?cb=${cb}`}
            alt="Player screen"
            className="w-full"
            onError={() => setError(true)}
            onLoad={() => setError(false)}
          />
        )}
      </div>
      <p className="text-xs text-neutral-500">
        {lastCapturedAt
          ? `最終キャプチャ: ${new Date(lastCapturedAt).toLocaleString('ja-JP', {
              timeZone: 'Asia/Tokyo',
            })} (${ageSec}秒前) · 5秒ごとに自動更新`
          : 'キャプチャ未取得 · 5秒ごとに再試行'}
      </p>
    </div>
  );
}
