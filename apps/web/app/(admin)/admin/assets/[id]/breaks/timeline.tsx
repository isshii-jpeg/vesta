'use client';

// 長尺動画のプレビューと CM 位置のタイムライン。マーカーを押すとその少し手前から再生する。

import { useRef, useState } from 'react';
import { formatDuration } from '@/lib/media-limits';

export type TimelineBreak = { atSec: number; natural: boolean; reason: string };
export type TimelineCandidate = { atSec: number; score: number; kinds: string[] };

export function BreakTimeline({
  src,
  durationSec,
  breaks,
  candidates,
}: {
  src: string | null;
  durationSec: number;
  breaks: TimelineBreak[];
  candidates: TimelineCandidate[];
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [pos, setPos] = useState(0);
  const pct = (t: number) => `${Math.min(100, (t / Math.max(1, durationSec)) * 100)}%`;
  const seek = (t: number) => {
    const v = videoRef.current;
    if (!v) return;
    // 切れ目の 5 秒前から: 話がどこで終わるか確認できるように
    v.currentTime = Math.max(0, t - 5);
    void v.play().catch(() => {});
  };

  return (
    <div className="space-y-3">
      {src ? (
        <video
          ref={videoRef}
          src={src}
          controls
          preload="metadata"
          onTimeUpdate={(e) => setPos(e.currentTarget.currentTime)}
          className="aspect-video w-full rounded-md bg-black"
        />
      ) : (
        <p className="text-sm text-neutral-500">プレビュー URL を発行できませんでした</p>
      )}

      <div>
        <div className="relative h-8 rounded bg-neutral-100">
          {/* 候補 (薄い線)。高いほど自然な切れ目 */}
          {candidates.map((c) => (
            <button
              key={`c-${c.atSec}`}
              type="button"
              onClick={() => seek(c.atSec)}
              title={`${formatDuration(c.atSec)} 候補 (${c.kinds.join('+')}, スコア ${c.score})`}
              className="absolute bottom-0 w-px bg-neutral-400 hover:bg-neutral-700"
              style={{ left: pct(c.atSec), height: `${Math.min(100, 25 + c.score * 12)}%` }}
            />
          ))}
          {/* 実際に入る位置 */}
          {breaks.map((b) => (
            <button
              key={`b-${b.atSec}`}
              type="button"
              onClick={() => seek(b.atSec)}
              title={`${formatDuration(b.atSec)} ${b.reason}`}
              className={
                'absolute top-0 h-full w-1.5 -translate-x-1/2 rounded ' +
                (b.natural ? 'bg-brand-600' : 'bg-amber-500')
              }
              style={{ left: pct(b.atSec) }}
            />
          ))}
          <div
            className="pointer-events-none absolute top-0 h-full w-px bg-sky-600"
            style={{ left: pct(pos) }}
          />
        </div>
        <div className="mt-1 flex justify-between text-[10px] text-neutral-500">
          <span>0:00</span>
          <span>{formatDuration(durationSec)}</span>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 text-xs">
        {breaks.map((b, i) => (
          <button
            key={`l-${b.atSec}`}
            type="button"
            onClick={() => seek(b.atSec)}
            className={
              'rounded-full px-3 py-1 ring-1 ' +
              (b.natural
                ? 'bg-brand-50 text-brand-800 ring-brand-200 hover:bg-brand-100'
                : 'bg-amber-50 text-amber-800 ring-amber-200 hover:bg-amber-100')
            }
          >
            CM{i + 1}: {formatDuration(b.atSec)} ({b.reason}) ▶
          </button>
        ))}
      </div>
    </div>
  );
}
