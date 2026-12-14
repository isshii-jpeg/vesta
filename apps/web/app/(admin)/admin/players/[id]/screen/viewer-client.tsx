'use client';

import { useEffect, useState } from 'react';
import type { ScreenPlayback } from '@/lib/screen-playback';

// 5 秒ごとに <img src> を再描画 (キャッシュ無効化のため cb を付与)。
// last-modified ヘッダー / ETag を見て、本当に新しい画像があるときだけ表示更新するのが
// 厳密だが、Server-side で lastScreenshotAt を polling して比較するシンプル版で十分。
const REFRESH_MS = 5_000;

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

export function ScreenViewerClient({
  playerId,
  initialLastCapturedAt,
  initialPlayback,
}: {
  playerId: string;
  initialLastCapturedAt: string | null;
  initialPlayback: ScreenPlayback | null;
}) {
  const [cb, setCb] = useState(() => Date.now());
  const [error, setError] = useState(false);
  const [lastCapturedAt, setLastCapturedAt] = useState(initialLastCapturedAt);
  const [playback, setPlayback] = useState(initialPlayback);
  // 再生位置を 1 秒ごとに進めて見せる (申告は heartbeat の 1 分ごと)
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(async () => {
      setCb(Date.now());
      // lastScreenshotAt と再生中の内容の polling
      try {
        const r = await fetch(`/api/admin/player-screenshot-meta?playerId=${playerId}`, {
          cache: 'no-store',
        });
        if (r.ok) {
          const d = (await r.json()) as {
            lastScreenshotAt: string | null;
            playback?: ScreenPlayback | null;
          };
          setLastCapturedAt(d.lastScreenshotAt);
          setPlayback(d.playback ?? null);
        }
      } catch {
        // 失敗は次の polling で再試行
      }
    }, REFRESH_MS);
    return () => clearInterval(t);
  }, [playerId]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(t);
  }, []);

  const ageSec = lastCapturedAt
    ? Math.max(0, Math.floor((now - new Date(lastCapturedAt).getTime()) / 1000))
    : null;

  // 動画の番はスクリーンショットが黒くなるので、代わりに再生中の動画を出す
  const videoPlaying = playback && playback.mediaType === 'VIDEO' && !playback.sleeping;
  let position: number | null = null;
  if (videoPlaying && playback.positionSec != null) {
    position = playback.positionSec + (now - new Date(playback.at).getTime()) / 1000;
    if (playback.durationSec != null) position = Math.min(position, playback.durationSec);
  }
  const progress =
    position != null && playback?.durationSec ? Math.min(1, position / playback.durationSec) : null;

  return (
    <div className="space-y-3">
      <div className="relative overflow-hidden rounded-lg border border-neutral-200 bg-neutral-950">
        {error ? (
          <div className="flex aspect-video items-center justify-center text-sm text-neutral-400">
            まだスクリーンショットが届いていません
          </div>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={`/api/admin/screenshot/${playerId}?cb=${cb}`}
            alt="Player screen"
            className={`w-full ${videoPlaying ? 'opacity-40' : ''}`}
            onError={() => setError(true)}
            onLoad={() => setError(false)}
          />
        )}
        {videoPlaying && (
          <div className="absolute inset-0 flex items-center justify-center p-6">
            <div className="w-full max-w-md rounded-lg bg-black/75 p-5 text-white">
              <p className="text-xs text-neutral-300">▶ 動画を再生中</p>
              <p className="mt-1 truncate text-lg font-semibold">{playback.title}</p>
              {position != null && (
                <>
                  <p className="mt-2 font-mono text-sm">
                    {formatTime(position)}
                    {playback.durationSec != null && ` / ${formatTime(playback.durationSec)}`}
                  </p>
                  {progress != null && (
                    <div className="mt-2 h-1.5 overflow-hidden rounded bg-neutral-700">
                      <div className="h-full bg-brand-600" style={{ width: `${progress * 100}%` }} />
                    </div>
                  )}
                </>
              )}
              <p className="mt-3 text-xs text-neutral-400">
                動画はスクリーンショットに写らない (黒くなる) ため、端末が報告した再生状態を表示しています。
                再生位置は約 1 分ごとの報告から推定しています。
              </p>
            </div>
          </div>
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
