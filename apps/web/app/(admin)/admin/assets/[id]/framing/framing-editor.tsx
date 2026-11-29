'use client';

// はめ方エディタ。
//   左: 元素材。クリックでフォーカルポイント (画面を埋めるときに残す位置)、
//       切り取りモードでは比率どおりの枠をドラッグで動かし、スライダーで大きさを変える。
//   右: 配信先の比率ごとの仕上がりプレビュー (実機と同じ描画部品) と画質の警告。

import { useEffect, useRef, useState, useTransition } from 'react';
import {
  FIT_LABELS,
  FITS,
  TARGET_ORIENTATIONS,
  TARGET_ORIENTATION_LABELS,
  aspectRatio,
  centeredCrop,
  qualityIssue,
  resolveFraming,
  type CropRect,
  type Fit,
  type Framing,
} from '@/lib/display';
import { FramedPreview } from '@/components/media-frame';
import { saveAdFraming } from './actions';

type Target = { aspect: string; players: string[] };

export function FramingEditor({
  adId,
  src,
  mediaType,
  dims: dbDims,
  initialFraming,
  initialTargetOrientation,
  targets,
}: {
  adId: string;
  src: string;
  mediaType: 'IMAGE' | 'VIDEO' | 'HTML';
  dims: { w: number; h: number } | null;
  initialFraming: Framing;
  initialTargetOrientation: string;
  targets: Target[];
}) {
  const [fit, setFit] = useState<Fit | ''>(initialFraming.fit ?? '');
  const [focal, setFocal] = useState(initialFraming.focal ?? null);
  const [background, setBackground] = useState<string>(initialFraming.background ?? '');
  const [crops, setCrops] = useState<Record<string, CropRect>>(initialFraming.crops ?? {});
  const [targetOrientation, setTargetOrientation] = useState(initialTargetOrientation);
  // 切り取りを編集中の比率 (null = フォーカルポイントを指定するモード)
  const [editing, setEditing] = useState<string | null>(null);
  const [measured, setMeasured] = useState<{ w: number; h: number } | null>(null);
  const dims = dbDims ?? measured;
  const [saving, startSaving] = useTransition();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const framing: Framing = {
    ...(fit ? { fit } : {}),
    ...(focal ? { focal } : {}),
    ...(background ? { background: background as Framing['background'] } : {}),
    ...(Object.keys(crops).length > 0 ? { crops } : {}),
  };

  const wrapRef = useRef<HTMLDivElement | null>(null);
  // サーバ描画の <img> は hydration より先に読み込みが終わることがあり、そのとき onLoad は
  // 発火しない。マウント時に読み込み済みかを見て寸法を拾う (動画の loadedmetadata も同じ)。
  const imgRef = useRef<HTMLImageElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const img = imgRef.current;
    if (img?.complete && img.naturalWidth > 0) setMeasured({ w: img.naturalWidth, h: img.naturalHeight });
    const v = videoRef.current;
    if (v && v.readyState >= 1 && v.videoWidth > 0) setMeasured({ w: v.videoWidth, h: v.videoHeight });
  }, []);
  const dragRef = useRef<{ startX: number; startY: number; rect: CropRect } | null>(null);

  const relPoint = (e: React.PointerEvent | React.MouseEvent) => {
    const r = wrapRef.current!.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
      y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
    };
  };

  const editingRect = editing ? crops[editing] : undefined;
  const fullCrop = editing && dims ? centeredCrop(dims.w, dims.h, editing) : null;
  // 枠の大きさ: 比率どおりの最大枠に対する割合
  const scale = editingRect && fullCrop ? editingRect.w / fullCrop.w : 1;

  const setCrop = (aspect: string, rect: CropRect | null) =>
    setCrops((prev) => {
      const next = { ...prev };
      if (rect) next[aspect] = rect;
      else delete next[aspect];
      return next;
    });

  const startCrop = (aspect: string) => {
    if (!dims) return;
    if (!crops[aspect]) setCrop(aspect, centeredCrop(dims.w, dims.h, aspect, focal ?? undefined));
    setEditing(aspect);
  };

  const resize = (s: number) => {
    if (!editing || !editingRect || !fullCrop) return;
    const w = fullCrop.w * s;
    const h = fullCrop.h * s;
    const cx = editingRect.x + editingRect.w / 2;
    const cy = editingRect.y + editingRect.h / 2;
    setCrop(editing, {
      w,
      h,
      x: Math.min(1 - w, Math.max(0, cx - w / 2)),
      y: Math.min(1 - h, Math.max(0, cy - h / 2)),
    });
  };

  const save = () => {
    setMessage(null);
    startSaving(async () => {
      const res = await saveAdFraming(adId, { framing, targetOrientation });
      setMessage(res.ok ? { ok: true, text: '保存しました。配信先の端末に順次反映されます。' } : { ok: false, text: res.error });
    });
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      {/* ── 左: 元素材と操作 ── */}
      <section className="space-y-4 rounded-lg border border-neutral-200 bg-white p-5">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <button
            type="button"
            onClick={() => setEditing(null)}
            className={
              'rounded-md border px-3 py-1.5 ' +
              (editing === null ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-neutral-300')
            }
          >
            残したい位置を指定
          </button>
          {targets.map((t) => (
            <button
              key={t.aspect}
              type="button"
              disabled={!dims}
              onClick={() => startCrop(t.aspect)}
              className={
                'rounded-md border px-3 py-1.5 disabled:opacity-40 ' +
                (editing === t.aspect ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-neutral-300')
              }
            >
              {t.aspect} を切り取る{crops[t.aspect] ? ' ✓' : ''}
            </button>
          ))}
        </div>
        <p className="text-xs text-neutral-500">
          {editing
            ? `${editing} の画面に出す範囲です。枠をドラッグして動かし、下のスライダーで大きさを変えます。`
            : '素材をクリックすると、画面を埋める (はみ出しを切る) ときに残す位置になります。'}
        </p>

        <div className="flex justify-center rounded bg-neutral-100 p-2">
          <div
            ref={wrapRef}
            className="relative inline-block select-none"
            style={{ cursor: editing ? 'default' : 'crosshair', touchAction: 'none' }}
            onClick={(e) => {
              if (!editing) setFocal(relPoint(e));
            }}
          >
            {mediaType === 'VIDEO' ? (
              <video
                ref={videoRef}
                src={`${src}#t=0.1`}
                muted
                playsInline
                preload="metadata"
                onLoadedMetadata={(e) =>
                  setMeasured({ w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight })
                }
                className="block max-h-[420px] max-w-full"
              />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                ref={imgRef}
                src={src}
                alt=""
                draggable={false}
                onLoad={(e) => setMeasured({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
                className="block max-h-[420px] max-w-full"
              />
            )}

            {!editing && focal && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-brand-600/70 shadow"
                style={{ left: `${focal.x * 100}%`, top: `${focal.y * 100}%` }}
              />
            )}

            {editing && editingRect && (
              <>
                {/* 枠の外を暗くする */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0"
                  style={{
                    background: 'rgba(0,0,0,0.55)',
                    clipPath: `polygon(0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${editingRect.x * 100}% ${editingRect.y * 100}%, ${editingRect.x * 100}% ${(editingRect.y + editingRect.h) * 100}%, ${(editingRect.x + editingRect.w) * 100}% ${(editingRect.y + editingRect.h) * 100}%, ${(editingRect.x + editingRect.w) * 100}% ${editingRect.y * 100}%, ${editingRect.x * 100}% ${editingRect.y * 100}%)`,
                    clipRule: 'evenodd',
                  }}
                />
                <div
                  className="absolute cursor-move border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.4)]"
                  style={{
                    left: `${editingRect.x * 100}%`,
                    top: `${editingRect.y * 100}%`,
                    width: `${editingRect.w * 100}%`,
                    height: `${editingRect.h * 100}%`,
                  }}
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    dragRef.current = { startX: e.clientX, startY: e.clientY, rect: editingRect };
                  }}
                  onPointerMove={(e) => {
                    const d = dragRef.current;
                    if (!d || !wrapRef.current) return;
                    const r = wrapRef.current.getBoundingClientRect();
                    const nx = d.rect.x + (e.clientX - d.startX) / r.width;
                    const ny = d.rect.y + (e.clientY - d.startY) / r.height;
                    setCrop(editing, {
                      ...d.rect,
                      x: Math.min(1 - d.rect.w, Math.max(0, nx)),
                      y: Math.min(1 - d.rect.h, Math.max(0, ny)),
                    });
                  }}
                  onPointerUp={() => {
                    dragRef.current = null;
                  }}
                />
              </>
            )}
          </div>
        </div>

        {editing && editingRect && (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <label className="flex flex-1 items-center gap-2">
              大きさ
              <input
                type="range"
                min={0.2}
                max={1}
                step={0.01}
                value={scale}
                onChange={(e) => resize(Number(e.target.value))}
                className="flex-1"
              />
            </label>
            <button
              type="button"
              onClick={() => {
                setCrop(editing, null);
                setEditing(null);
              }}
              className="text-xs text-neutral-500 underline"
            >
              {editing} の切り取りをやめる
            </button>
          </div>
        )}
        {!dims && <p className="text-xs text-neutral-500">素材の寸法を読み込み中です (読み込めるまで切り取りはできません)。</p>}

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="font-medium">はめ方 (切り取りしない比率に使う)</span>
            <select
              value={fit}
              onChange={(e) => setFit(e.target.value as Fit | '')}
              className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2"
            >
              <option value="">端末の既定に従う</option>
              {FITS.map((f) => (
                <option key={f} value={f}>
                  {FIT_LABELS[f]}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            <span className="font-medium">余白の背景</span>
            <select
              value={background.startsWith('#') ? 'color' : background}
              onChange={(e) => setBackground(e.target.value === 'color' ? '#000000' : e.target.value)}
              className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2"
            >
              <option value="">端末の既定に従う</option>
              <option value="black">黒</option>
              <option value="blur">素材をぼかす (画像のみ)</option>
              <option value="color">色を指定</option>
            </select>
            {background.startsWith('#') && (
              <input
                type="color"
                value={background}
                onChange={(e) => setBackground(e.target.value)}
                className="mt-2 h-8 w-12 rounded border border-neutral-300"
              />
            )}
          </label>
          <label className="block text-sm">
            <span className="font-medium">対象の向き</span>
            <select
              value={targetOrientation}
              onChange={(e) => setTargetOrientation(e.target.value)}
              className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2"
            >
              {TARGET_ORIENTATIONS.map((o) => (
                <option key={o} value={o}>
                  {TARGET_ORIENTATION_LABELS[o]}
                </option>
              ))}
            </select>
            <span className="mt-1 block text-xs text-neutral-500">運営広告として挿入するとき、向きの合わない端末には出しません。</span>
          </label>
          {focal && (
            <div className="text-sm">
              <span className="font-medium">残したい位置</span>
              <p className="mt-1 text-neutral-600">
                左から {Math.round(focal.x * 100)}% · 上から {Math.round(focal.y * 100)}%{' '}
                <button type="button" onClick={() => setFocal(null)} className="text-xs text-neutral-500 underline">
                  中央に戻す
                </button>
              </p>
            </div>
          )}
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={save}
            disabled={saving}
            className="rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60"
          >
            {saving ? '保存中…' : '保存'}
          </button>
          {message && (
            <span className={'text-sm ' + (message.ok ? 'text-emerald-700' : 'text-brand-700')}>{message.text}</span>
          )}
        </div>
      </section>

      {/* ── 右: 比率ごとの仕上がり ── */}
      <section className="space-y-4 rounded-lg border border-neutral-200 bg-white p-5">
        <h2 className="text-sm font-semibold">端末での見え方</h2>
        <p className="text-xs text-neutral-500">「端末の既定に従う」の部分は、全体を収める・黒背景として表示しています。</p>
        <div className="grid gap-4 sm:grid-cols-2">
          {targets.map((t) => {
            const resolved = resolveFraming({ aspect: t.aspect, defaultFit: 'contain', background: 'black' }, framing);
            const issue = dims ? qualityIssue({ widthPx: dims.w, heightPx: dims.h }, t.aspect, resolved) : null;
            return (
              <figure key={t.aspect} className="space-y-1.5">
                <div className="flex items-center justify-center rounded bg-neutral-100 p-2" style={{ height: 220 }}>
                  <FramedPreview
                    aspect={t.aspect}
                    framing={resolved}
                    src={src}
                    mediaType={mediaType}
                    className="rounded-sm"
                    // 枠 (高さ 220px・幅は列幅) に収まる向きで大きさを決める
                    style={aspectRatio(t.aspect) >= 1.3 ? { width: '100%' } : { height: '100%' }}
                  />
                </div>
                <figcaption className="text-xs">
                  <span className="font-medium">{t.aspect}</span>
                  <span className="text-neutral-500">
                    {' '}
                    · {t.players.length > 0 ? `${t.players.length} 台 (${t.players.slice(0, 3).join('、')}${t.players.length > 3 ? ' ほか' : ''})` : '配信先なし'}
                    {resolved.crop ? ' · 切り取り' : ` · ${FIT_LABELS[resolved.fit]}`}
                  </span>
                  {issue?.lowRes && (
                    <span className="mt-0.5 block text-amber-700">
                      ⚠ 約 {issue.upscale.toFixed(1)} 倍に引き伸ばされ、ぼやけます
                    </span>
                  )}
                  {issue?.aspectMismatch && (
                    <span className="mt-0.5 block text-amber-700">⚠ 比率が合わず余白が大きく出ます。切り取りか「画面を埋める」がおすすめです</span>
                  )}
                </figcaption>
              </figure>
            );
          })}
        </div>
      </section>
    </div>
  );
}
