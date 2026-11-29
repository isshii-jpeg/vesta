'use client';

// 端末 1 台ぶんの「流れる予定の映像」を仮想的に再生するプレビュー。
// 広告挿入ページ (操作つき) と端末一覧のグリッド (自動再生のタイル) で共用する。
// 実機の画面を取ってくるのではなく、サーバが合成した 1 ループ (挿入広告込み) を
// 端末と同じ規則で順に流す: 画像は設定秒数、動画は最後まで。
// WBGT バッジの出方も端末側 (app/player/runtime.tsx の useWbgtVisible) に合わせる。

import { useEffect, useRef, useState } from 'react';
import { WbgtBadge, badgePositionStyle } from '@/components/wbgt-badge';
import { FrameBackdrop, mediaElementStyle, type FramingLike } from '@/components/media-frame';
import { aspectRatio } from '@/lib/display';
import type { WbgtMode } from '@/lib/wbgt';

export type PreviewItem = {
  adId: string;
  title: string;
  // 端末と同じく、VIDEO 以外は画像として設定秒数だけ表示する
  mediaType: 'IMAGE' | 'VIDEO' | 'HTML';
  mediaUrl: string;
  durationSec: number;
  // 運営広告として挿入されたアイテム
  inserted: boolean;
  // 端末の比率に合わせて解決済みのはめ方 (無ければ全体を収める)
  framing?: FramingLike;
};

export type PreviewWbgt = {
  prefecture: string;
  spotName: string | null;
  wbgtC: number;
  level: 1 | 2 | 3 | 4 | 5;
  levelLabel: string;
  creditText: string;
  showSpotName: boolean;
  showLevelLabel: boolean;
  showCredit: boolean;
  position: 'TOP_RIGHT' | 'BOTTOM_RIGHT' | 'TOP_LEFT' | 'BOTTOM_LEFT';
  scale: number;
  mode: WbgtMode;
  betweenAdsSec: number;
  intervalMinutes: number;
  intervalShowSec: number;
  alertThreshold: number;
};

const SPEEDS = [1, 2, 4] as const;

function fmtClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

// 端末側の表示タイミングを、プレビューの再生位置から決める。
// INTERVAL は実機では実時間で回るが、ここではループ先頭を起点にする (シークで確認できるように)。
function wbgtVisibleAt(w: PreviewWbgt, itemElapsed: number, globalTime: number): boolean {
  switch (w.mode) {
    case 'ALWAYS':
      return true;
    case 'ALERT_ONLY':
      return w.level >= w.alertThreshold;
    case 'BETWEEN_ADS':
      return itemElapsed < w.betweenAdsSec;
    case 'INTERVAL':
      return globalTime % (w.intervalMinutes * 60) < w.intervalShowSec;
  }
}

export function InsertionPreview({
  items,
  wbgt,
  compact = false,
  forcePlaying,
  aspect,
}: {
  // 端末の画面比率 ("9:16" など)。無ければ 16:9
  aspect?: string;
  items: PreviewItem[];
  wbgt: PreviewWbgt | null;
  // タイル表示: 操作ボタンを出さず、細い進行バーだけにする
  compact?: boolean;
  // 指定すると再生/停止を外から決める (タイルは画面内に入っている間だけ再生)
  forcePlaying?: boolean;
}) {
  const len = items.length;

  const [playingState, setPlaying] = useState(false);
  const playing = forcePlaying ?? playingState;
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const [idx, setIdx] = useState(0);
  const [elapsed, setElapsed] = useState(0); // 現在アイテム内の経過秒 (描画用)
  // 動画の実測尺 (adId -> 秒)。読み込めたらタイムラインに反映する。
  const [videoDurByAd, setVideoDurByAd] = useState<Record<string, number>>({});

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const elapsedRef = useRef(0);
  // 別のアイテムへまたいでシークしたとき、その動画の loadedmetadata で当てる位置
  const pendingSeekRef = useRef<number | null>(null);
  const seekingRef = useRef(false);

  const safeIdx = len > 0 ? idx % len : 0;
  const current = len > 0 ? items[safeIdx]! : null;
  const isVideo = current?.mediaType === 'VIDEO';

  const durationOf = (it: PreviewItem): number =>
    it.mediaType === 'VIDEO' ? (videoDurByAd[it.adId] ?? it.durationSec) : it.durationSec;
  const durations = items.map(durationOf);
  const total = durations.reduce((a, b) => a + b, 0);
  const starts: number[] = [];
  {
    let acc = 0;
    for (const d of durations) {
      starts.push(acc);
      acc += d;
    }
  }
  const curDur = durations[safeIdx] ?? 0;
  const itemElapsed = Math.min(elapsed, curDur);
  const globalTime = (starts[safeIdx] ?? 0) + itemElapsed;

  const goTo = (nextIdx: number, offsetSec: number) => {
    const n = len > 0 ? ((nextIdx % len) + len) % len : 0;
    elapsedRef.current = offsetSec;
    setElapsed(offsetSec);
    if (items[n]?.mediaType === 'VIDEO') {
      if (n === safeIdx && videoRef.current) videoRef.current.currentTime = offsetSec;
      else pendingSeekRef.current = offsetSec;
    }
    setIdx(n);
  };
  const goNext = () => goTo(safeIdx + 1, 0);

  const seekTo = (t: number) => {
    let j = 0;
    while (j < len - 1 && t >= starts[j + 1]!) j++;
    goTo(j, Math.max(0, t - starts[j]!));
  };

  // 再生ループ: 画像は経過時間を自前で数え、動画は <video> の currentTime を読む。
  useEffect(() => {
    if (!playing || len === 0) return;
    let prev = performance.now();
    let raf = 0;
    const tick = () => {
      const now = performance.now();
      const dt = ((now - prev) / 1000) * speed;
      prev = now;
      const cur = items[safeIdx];
      if (cur && !seekingRef.current) {
        if (cur.mediaType === 'VIDEO') {
          // 切替は onEnded に任せる
          if (videoRef.current) elapsedRef.current = videoRef.current.currentTime;
        } else {
          elapsedRef.current += dt;
          if (elapsedRef.current >= durationOf(cur)) {
            goTo(safeIdx + 1, 0);
            prev = performance.now();
          }
        }
        setElapsed(elapsedRef.current);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, safeIdx, len, total, speed]);

  // 再生状態と速度を実際の <video> に反映
  useEffect(() => {
    const v = videoRef.current;
    if (!isVideo || !v) return;
    v.playbackRate = speed;
    if (playing) void v.play().catch(() => {});
    else v.pause();
  }, [playing, isVideo, safeIdx, speed]);

  if (len === 0 || !current) {
    return (
      <div className="flex aspect-video w-full items-center justify-center rounded bg-neutral-100 text-sm text-neutral-500">
        プレビューできる素材がありません
      </div>
    );
  }

  const showWbgt = wbgt !== null && wbgtVisibleAt(wbgt, itemElapsed, globalTime);

  return (
    <div className={compact ? 'space-y-1' : 'space-y-3'}>
      <div className="flex aspect-video w-full items-center justify-center overflow-hidden rounded bg-neutral-900">
      <div
        className="relative overflow-hidden bg-black"
        style={
          aspectRatio(aspect ?? '16:9') >= 16 / 9
            ? { width: '100%', aspectRatio: String(aspectRatio(aspect ?? '16:9')) }
            : { height: '100%', aspectRatio: String(aspectRatio(aspect ?? '16:9')) }
        }
      >
        <FrameBackdrop framing={current.framing} src={current.mediaUrl} mediaType={current.mediaType} />
        {isVideo ? (
          <video
            // 同じ広告が続けて出ても作り直されるよう、位置も key に入れる
            key={`${safeIdx}-${current.adId}`}
            ref={videoRef}
            src={current.mediaUrl}
            autoPlay={playing}
            muted
            playsInline
            preload="metadata"
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              const d = v.duration || 0;
              setVideoDurByAd((m) => (m[current.adId] === d ? m : { ...m, [current.adId]: d }));
              v.playbackRate = speed;
              if (pendingSeekRef.current != null) {
                v.currentTime = Math.min(pendingSeekRef.current, d);
                pendingSeekRef.current = null;
              }
            }}
            onEnded={goNext}
            onError={() => {
              if (len > 1 && playing) goNext();
            }}
            style={mediaElementStyle(current.framing)}
          />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={`${safeIdx}-${current.adId}`}
            src={current.mediaUrl}
            alt={current.title}
            style={mediaElementStyle(current.framing)}
          />
        )}

        {showWbgt && wbgt && (
          <div style={{ position: 'absolute', ...badgePositionStyle(wbgt.position, '8px') }}>
            <WbgtBadge
              prefecture={wbgt.prefecture}
              spotName={wbgt.spotName}
              wbgtC={wbgt.wbgtC}
              level={wbgt.level}
              levelLabel={wbgt.levelLabel}
              showSpotName={wbgt.showSpotName}
              showLevelLabel={wbgt.showLevelLabel}
              showCredit={wbgt.showCredit}
              creditText={wbgt.creditText}
              scale={wbgt.scale * 0.5}
              unit="em"
            />
          </div>
        )}

        <div className="absolute left-2 top-2 flex items-center gap-1.5 rounded bg-black/60 px-2 py-0.5 text-[11px] text-white">
          <span
            className={
              'rounded px-1 text-[10px] font-medium ' +
              (current.inserted ? 'bg-amber-400 text-black' : 'bg-white/20')
            }
          >
            {current.inserted ? '運営広告' : 'スクール'}
          </span>
          {safeIdx + 1} / {len} · {current.title}
        </div>
      </div>
      </div>

      {compact && (
        <div className="flex h-1.5 overflow-hidden rounded">
          {items.map((it, i) => (
            <div
              key={i}
              style={{ flexGrow: Math.max(durations[i]!, 0.01), flexBasis: 0 }}
              className={
                (it.inserted ? 'bg-amber-400' : 'bg-neutral-300') +
                (i === safeIdx ? '' : ' opacity-40')
              }
            />
          ))}
        </div>
      )}

      {/* シークバー: 1 ループを素材ごとの区間に分けて表示 (黄 = 運営広告)。クリック/ドラッグで移動 */}
      {!compact && (
      <div>
        <div className="relative h-6">
          <div className="absolute inset-0 flex overflow-hidden rounded">
            {items.map((it, i) => (
              <div
                key={i}
                title={`${it.inserted ? '運営広告' : 'スクール'}: ${it.title} (${fmtClock(durations[i]!)})`}
                style={{ flexGrow: Math.max(durations[i]!, 0.01), flexBasis: 0 }}
                className={
                  'border-r border-white/70 last:border-r-0 ' +
                  (it.inserted ? 'bg-amber-400' : 'bg-neutral-300') +
                  (i === safeIdx ? ' opacity-100' : ' opacity-60')
                }
              />
            ))}
          </div>
          <div
            className="pointer-events-none absolute inset-y-0 w-0.5 bg-brand-700"
            style={{ left: `${total > 0 ? (Math.min(globalTime, total) / total) * 100 : 0}%` }}
          />
          <input
            type="range"
            aria-label="再生位置"
            min={0}
            max={total > 0 ? total : 1}
            step={0.1}
            value={Math.min(globalTime, total)}
            onChange={(e) => seekTo(Number(e.target.value))}
            onPointerDown={() => {
              seekingRef.current = true;
            }}
            onPointerUp={() => {
              seekingRef.current = false;
            }}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          />
        </div>
        <div className="mt-1 flex justify-between text-[11px] tabular-nums text-neutral-600">
          <span>{fmtClock(globalTime)}</span>
          <span>1 ループ {fmtClock(total)}</span>
        </div>
      </div>
      )}

      {!compact && (
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <button
          type="button"
          onClick={() => setPlaying((p) => !p)}
          className="rounded-md bg-brand-600 px-3 py-1.5 font-medium text-white hover:bg-brand-700"
        >
          {playing ? '■ 停止' : '▶ 再生'}
        </button>
        <button
          type="button"
          onClick={() => goTo(safeIdx - 1, 0)}
          className="rounded-md border border-neutral-300 px-3 py-1.5 hover:bg-neutral-50"
        >
          ⏮ 前へ
        </button>
        <button
          type="button"
          onClick={goNext}
          className="rounded-md border border-neutral-300 px-3 py-1.5 hover:bg-neutral-50"
        >
          次へ ⏭
        </button>
        <span className="ml-2 text-neutral-600">速度</span>
        {SPEEDS.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setSpeed(s)}
            className={
              'rounded-md border px-2 py-1.5 ' +
              (speed === s
                ? 'border-brand-600 bg-brand-600 text-white'
                : 'border-neutral-300 hover:bg-neutral-50')
            }
          >
            {s}x
          </button>
        ))}
        <span className="ml-auto flex items-center gap-3 text-neutral-600">
          <span className="flex items-center gap-1">
            <span className="inline-block h-2.5 w-2.5 rounded-sm bg-neutral-300" /> スクールのコンテンツ
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block h-2.5 w-2.5 rounded-sm bg-amber-400" /> 運営広告
          </span>
        </span>
      </div>
      )}
    </div>
  );
}

// 署名 URL は 1 時間で切れるので、開きっぱなしのタイルはこの間隔で素材を取り直す
const TILE_REFRESH_MS = 45 * 60 * 1000;

// 端末一覧のタイル: 自動再生・ループ・操作なし。
// 一覧は 30 秒ごとに再読み込みされ、そのたびに署名 URL が変わる。素直に props を流すと
// 再生が毎回先頭に戻るので、配信内容 (contentKey = 指紋) が変わるまでは最初の素材を持ち続ける。
export function VirtualPlayerTile({
  contentKey,
  items,
  wbgt,
  aspect,
}: {
  aspect?: string;
  contentKey: string;
  items: PreviewItem[];
  wbgt: PreviewWbgt | null;
}) {
  const [held, setHeld] = useState({ contentKey, items, at: Date.now() });
  if (held.contentKey !== contentKey || Date.now() - held.at > TILE_REFRESH_MS) {
    setHeld({ contentKey, items, at: Date.now() });
  }

  // 画面外のタイルは止める (端末が多いときに動画を全部同時に回さない)
  const ref = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setInView(e?.isIntersecting ?? false), {
      rootMargin: '100px',
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <div ref={ref}>
      <InsertionPreview
        key={`${held.contentKey}-${held.at}`}
        items={held.items}
        wbgt={wbgt}
        aspect={aspect}
        compact
        forcePlaying={inView}
      />
    </div>
  );
}
