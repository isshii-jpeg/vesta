'use client';

import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Transition, MediaType } from '@prisma/client';
import {
  DndContext,
  PointerSensor,
  KeyboardSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  reorderPlaylistItems,
  updatePlaylistItem,
  removePlaylistItem,
  addPlaylistItem,
} from '../actions';
import { AssetUploadForm } from '../../assets/upload-form';
import { WbgtBadge, badgePositionStyle } from '@/components/wbgt-badge';

// プレビュー上に重ねる WBGT オーバーレイ (端末詳細で WBGT が ON のときだけ渡す)。
export type WbgtPreviewOverlay = {
  prefecture: string;
  spotName: string | null;
  wbgtC: number;
  level: 1 | 2 | 3 | 4 | 5;
  levelLabel: string;
  showSpotName: boolean;
  showLevelLabel: boolean;
  showCredit: boolean;
  position: 'TOP_RIGHT' | 'BOTTOM_RIGHT' | 'TOP_LEFT' | 'BOTTOM_LEFT';
  scale: number; // resolveScale() の結果 (vmin 倍率)
};

export type EditorItem = {
  id: string;
  adId: string;
  title: string;
  orgName: string;
  isHouse: boolean;
  mediaType: MediaType;
  mediaUrl: string | null; // signed
  baseDurationSec: number;
  durationOverride: number | null;
  transition: Transition;
};

export type AvailableAsset = {
  id: string;
  title: string;
  orgName: string;
  isHouse: boolean;
  mediaType: MediaType;
  durationSec: number;
  signedUrl: string | null;
};

const TRANSITION_LABEL: Record<Transition, string> = {
  NONE: 'なし (カット)',
  FADE: 'フェード',
};

export function PlaylistEditor({
  playlistId,
  initialItems,
  availableAssets,
  layout = 'wide',
  wbgtOverlay = null,
}: {
  playlistId: string;
  initialItems: EditorItem[];
  availableAssets: AvailableAsset[];
  // wide: 2 カラム (プレイリスト詳細用) / stacked: 縦積み (端末詳細への埋め込み用)
  layout?: 'wide' | 'stacked';
  // 端末詳細で WBGT が ON のとき、プレビューに重ねて表示する
  wbgtOverlay?: WbgtPreviewOverlay | null;
}) {
  const router = useRouter();
  const [items, setItems] = useState<EditorItem[]>(initialItems);
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  // 親 (page.tsx) から最新データが流れてきたら同期
  useEffect(() => {
    setItems(initialItems);
  }, [initialItems]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  function handleDragEnd(e: DragEndEvent) {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const oldIndex = items.findIndex((i) => i.id === active.id);
    const newIndex = items.findIndex((i) => i.id === over.id);
    if (oldIndex < 0 || newIndex < 0) return;
    const next = arrayMove(items, oldIndex, newIndex);
    setItems(next);
    startTransition(async () => {
      try {
        await reorderPlaylistItems(
          playlistId,
          next.map((i) => i.id),
        );
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : '並べ替えに失敗しました');
        setItems(items); // rollback
      }
    });
  }

  function patchItem(itemId: string, patch: Partial<EditorItem>) {
    setItems((prev) => prev.map((i) => (i.id === itemId ? { ...i, ...patch } : i)));
  }

  function commitItemUpdate(
    itemId: string,
    patch: { transition?: Transition; durationOverride?: number | null },
  ) {
    startTransition(async () => {
      try {
        await updatePlaylistItem(playlistId, itemId, patch);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : '更新に失敗しました');
        router.refresh();
      }
    });
  }

  const totalDuration = items.reduce(
    (sum, i) => sum + (i.durationOverride ?? i.baseDurationSec),
    0,
  );

  const usedIds = useMemo(() => new Set(items.map((i) => i.adId)), [items]);
  const unusedAssets = availableAssets.filter((a) => !usedIds.has(a.id));

  const orderSection = (
        <section className="rounded-lg border border-neutral-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-semibold">再生順</h2>
              <p className="text-xs text-neutral-500">
                行をドラッグして並べ替え。{items.length} 件 / 合計 {totalDuration} 秒
                {isPending && <span className="ml-2 text-brand-700">保存中...</span>}
              </p>
            </div>
          </div>

          {error && (
            <p className="mt-3 rounded bg-brand-50 p-2 text-xs text-brand-700">{error}</p>
          )}

          {items.length === 0 ? (
            <p className="mt-4 rounded border border-dashed border-neutral-300 p-6 text-center text-sm text-neutral-500">
              アセットがありません。右パネルから追加またはアップロードしてください。
            </p>
          ) : (
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
              <SortableContext items={items.map((i) => i.id)} strategy={verticalListSortingStrategy}>
                <ol className="mt-4 space-y-2">
                  {items.map((item, idx) => (
                    <SortableRow
                      key={item.id}
                      item={item}
                      index={idx}
                      onPatch={(patch) => {
                        patchItem(item.id, patch);
                        commitItemUpdate(item.id, patch);
                      }}
                      onPatchLocal={(patch) => patchItem(item.id, patch)}
                      onCommitDuration={(value) =>
                        commitItemUpdate(item.id, { durationOverride: value })
                      }
                      onRemove={() =>
                        startTransition(async () => {
                          try {
                            await removePlaylistItem(playlistId, item.id);
                            setItems((prev) => prev.filter((i) => i.id !== item.id));
                          } catch (err) {
                            setError(err instanceof Error ? err.message : '削除に失敗しました');
                          }
                        })
                      }
                    />
                  ))}
                </ol>
              </SortableContext>
            </DndContext>
          )}
        </section>
  );

  const previewSection = (
        <section className="rounded-lg border border-neutral-200 bg-white p-5">
          <h2 className="text-lg font-semibold">プレビュー</h2>
          <p className="text-xs text-neutral-500">
            このプレイリストをそのまま再生 (トランジション・画像秒数も含む)。実機の見え方を確認できます。
          </p>
          <PreviewPanel items={items} wbgtOverlay={wbgtOverlay} />
        </section>
  );

  const addPane = (
        <section className="rounded-lg border border-neutral-200 bg-white p-5">
          <h2 className="text-sm font-semibold">アセットを追加</h2>
          <p className="mt-1 text-xs text-neutral-500">
            既存のアセットから選択、または下のフォームから新規アップロード
          </p>

          {unusedAssets.length > 0 && (
            <form
              action={addPlaylistItem.bind(null, playlistId)}
              className="mt-3 space-y-2 rounded border border-neutral-200 p-3"
            >
              <label className="block">
                <span className="text-xs text-neutral-600">アセット</span>
                <select
                  name="adId"
                  required
                  defaultValue=""
                  className="mt-1 block w-full rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
                >
                  <option value="" disabled>
                    選択...
                  </option>
                  {unusedAssets.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.isHouse ? '[内]' : '[外]'} {a.title} · {a.mediaType} · {a.durationSec}秒
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-xs text-neutral-600">遷移</span>
                <select
                  name="transition"
                  defaultValue={Transition.NONE}
                  className="mt-1 block w-full rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
                >
                  {Object.values(Transition).map((t) => (
                    <option key={t} value={t}>
                      {TRANSITION_LABEL[t]}
                    </option>
                  ))}
                </select>
              </label>
              <p className="text-[11px] text-neutral-500">
                画像の表示秒数は追加後に一覧で設定できます。動画は素材の長さで再生されます。
              </p>
              <button
                type="submit"
                className="w-full rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700"
              >
                プレイリストに追加
              </button>
            </form>
          )}

          <details className="mt-3 rounded border border-neutral-200">
            <summary className="cursor-pointer px-3 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50">
              新規アセットをアップロードして追加
            </summary>
            <div className="border-t border-neutral-200 p-3">
              <AssetUploadForm
                playlists={[]}
                defaultPlaylistId={playlistId}
                compact
                onUploaded={() => router.refresh()}
              />
            </div>
          </details>
        </section>
  );

  // stacked: 縦積み 1 カラム (端末詳細ページへの埋め込み用。狭いコンテナでもはみ出さない)
  if (layout === 'stacked') {
    return (
      <div className="space-y-6">
        {orderSection}
        {addPane}
        {previewSection}
      </div>
    );
  }

  // wide: 2 カラム (プレイリスト詳細ページ用。右にアセット追加を sticky 表示)
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_22rem]">
      <div className="space-y-6">
        {orderSection}
        {previewSection}
      </div>
      <div className="space-y-4 lg:sticky lg:top-6 lg:self-start">{addPane}</div>
    </div>
  );
}

function SortableRow({
  item,
  index,
  onPatch,
  onPatchLocal,
  onCommitDuration,
  onRemove,
}: {
  item: EditorItem;
  index: number;
  onPatch: (patch: Partial<EditorItem>) => void;
  onPatchLocal: (patch: Partial<EditorItem>) => void;
  onCommitDuration: (value: number | null) => void;
  onRemove: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: item.id,
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : 1,
  };

  return (
    <li
      ref={setNodeRef}
      style={style}
      className="flex items-stretch gap-2 rounded border border-neutral-200 bg-white p-2 shadow-sm sm:gap-3"
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        className="flex w-6 cursor-grab items-center justify-center rounded text-neutral-400 hover:bg-neutral-100 active:cursor-grabbing"
        aria-label="ドラッグして並べ替え"
      >
        ⠿
      </button>

      <span className="flex w-6 items-center justify-center text-sm font-semibold text-neutral-500">
        {index + 1}
      </span>

      <div className="h-12 w-20 shrink-0 overflow-hidden rounded bg-neutral-100 sm:h-16 sm:w-28">
        {item.mediaUrl ? (
          item.mediaType === 'VIDEO' ? (
            <video
              src={item.mediaUrl}
              muted
              playsInline
              preload="metadata"
              className="h-full w-full object-cover"
            />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={item.mediaUrl} alt={item.title} className="h-full w-full object-cover" />
          )
        ) : (
          <div className="flex h-full w-full items-center justify-center text-[10px] text-neutral-500">
            no preview
          </div>
        )}
      </div>

      <div className="flex-1 space-y-1">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium">{item.title}</span>
          <span
            className={`rounded px-1.5 py-0.5 text-[10px] ${
              item.isHouse ? 'bg-brand-100 text-brand-800' : 'bg-neutral-100 text-neutral-700'
            }`}
          >
            {item.isHouse ? '管理者' : '広告主'}
          </span>
          <span className="text-xs text-neutral-500">{item.mediaType}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* 秒数指定は画像のみ。動画は素材の長さで再生されるため指定不可。 */}
          {item.mediaType === 'VIDEO' ? (
            <span className="flex items-center gap-1 text-xs text-neutral-500">
              <span>再生時間</span>
              <span className="rounded bg-neutral-100 px-2 py-0.5">動画の長さ (自動)</span>
            </span>
          ) : (
            <label className="flex items-center gap-1 text-xs text-neutral-600">
              <span>表示秒数</span>
              <input
                type="number"
                min={1}
                max={600}
                value={item.durationOverride ?? item.baseDurationSec}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  onPatchLocal({ durationOverride: Number.isFinite(v) && v > 0 ? v : null });
                }}
                onBlur={(e) => {
                  const v = Number(e.target.value);
                  if (!Number.isFinite(v) || v <= 0) {
                    onCommitDuration(null);
                  } else if (v === item.baseDurationSec) {
                    onCommitDuration(null);
                  } else {
                    onCommitDuration(v);
                  }
                }}
                className="w-20 rounded border border-neutral-300 px-2 py-0.5 text-xs"
              />
              {item.durationOverride && (
                <button
                  type="button"
                  onClick={() => {
                    onPatchLocal({ durationOverride: null });
                    onCommitDuration(null);
                  }}
                  className="text-[10px] text-neutral-500 underline hover:text-brand-700"
                >
                  素材尺に戻す
                </button>
              )}
            </label>
          )}

          <label className="flex items-center gap-1 text-xs text-neutral-600">
            <span>遷移</span>
            <select
              value={item.transition}
              onChange={(e) => {
                const v = e.target.value as Transition;
                onPatch({ transition: v });
              }}
              className="rounded border border-neutral-300 px-2 py-0.5 text-xs"
            >
              {Object.values(Transition).map((t) => (
                <option key={t} value={t}>
                  {TRANSITION_LABEL[t]}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <button
        type="button"
        onClick={onRemove}
        className="self-start rounded border border-brand-300 px-2 py-1 text-xs text-brand-700 hover:bg-brand-50"
      >
        削除
      </button>
    </li>
  );
}

function fmtClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function PreviewPanel({
  items,
  wbgtOverlay,
}: {
  items: EditorItem[];
  wbgtOverlay?: WbgtPreviewOverlay | null;
}) {
  const playable = items.filter((i) => i.mediaUrl);
  const [playing, setPlaying] = useState(false);
  const [step, setStep] = useState(0);
  const [fadeIn, setFadeIn] = useState(true);
  // 動画のシーク用: 現在位置と長さ (秒)
  const [videoTime, setVideoTime] = useState(0);
  const [videoDur, setVideoDur] = useState(0);
  const [seeking, setSeeking] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const len = playable.length;
  const current = len > 0 ? playable[step % len]! : null;
  const isVideo = current?.mediaType === 'VIDEO';
  // 動画要素の key は「アイテム id」だけにする。同一アイテムのループ時に
  // 再マウントさせない (再マウントすると読み込み中の黒画面が一瞬挟まるため)。
  const mediaKey = current?.id ?? 'none';

  const advance = () => setStep((s) => s + 1);

  // 次アイテムへ進む共通処理。playable が 1 件だけなら「同じ動画をその場で
  // 頭出しして再生」= 再マウントせずシームレスにループする。
  const handleEnded = () => {
    const v = videoRef.current;
    if (len <= 1 && isVideo && v) {
      v.currentTime = 0;
      void v.play();
      return;
    }
    advance();
  };

  // フェード (画像のみ): 表示の冒頭 ~400ms かけて opacity 0→1。
  // 動画にフェードを掛けると再生位置操作と干渉して黒くなることがあるので画像に限定。
  useEffect(() => {
    if (!playing || !current || isVideo) return;
    setFadeIn(false);
    const t = requestAnimationFrame(() => setFadeIn(true));
    return () => cancelAnimationFrame(t);
  }, [playing, current, step, isVideo]);

  // 画像はタイマーで次へ (durationOverride or 素材尺)。動画は onEnded まで待つ。
  useEffect(() => {
    if (!playing || !current || isVideo) return;
    const dur = (current.durationOverride ?? current.baseDurationSec) * 1000;
    const t = setTimeout(advance, dur);
    return () => clearTimeout(t);
  }, [playing, current, step, isVideo]);

  // playing 状態を実際の <video> に反映 (シークバー操作後の再生継続などのため)
  useEffect(() => {
    if (!isVideo) return;
    const v = videoRef.current;
    if (!v) return;
    if (playing) void v.play().catch(() => {});
    else v.pause();
  }, [playing, isVideo, mediaKey]);

  if (len === 0) {
    return (
      <div className="mt-3 flex aspect-video w-full items-center justify-center rounded bg-neutral-100 text-sm text-neutral-500">
        プレビューできるアイテムがありません
      </div>
    );
  }

  const opacity = !isVideo && current?.transition === 'FADE' && playing ? (fadeIn ? 1 : 0) : 1;
  const transitionStyle =
    !isVideo && current?.transition === 'FADE' ? 'opacity 400ms ease-in-out' : 'none';

  return (
    <div className="mt-3 space-y-2">
      <div className="relative aspect-video w-full overflow-hidden rounded bg-black">
        {current ? (
          isVideo ? (
            <video
              key={mediaKey}
              ref={videoRef}
              src={current.mediaUrl ?? ''}
              autoPlay={playing}
              muted
              playsInline
              preload="metadata"
              onLoadedMetadata={(e) => {
                setVideoDur(e.currentTarget.duration || 0);
                setVideoTime(e.currentTarget.currentTime || 0);
              }}
              onTimeUpdate={(e) => {
                if (!seeking) setVideoTime(e.currentTarget.currentTime);
              }}
              onEnded={handleEnded}
              onError={() => {
                // 複数アイテムのときだけ次へスキップ。1 件だけなら無限リロードを避ける。
                if (len > 1) advance();
              }}
              className="h-full w-full object-contain"
            />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={`${mediaKey}-${step}`}
              src={current.mediaUrl ?? ''}
              alt={current.title}
              style={{ opacity, transition: transitionStyle }}
              className="h-full w-full object-contain"
            />
          )
        ) : null}

        {/* WBGT オーバーレイ (端末詳細で ON のとき) */}
        {wbgtOverlay && (
          <div style={{ position: 'absolute', ...badgePositionStyle(wbgtOverlay.position, '8px') }}>
            <WbgtBadge
              prefecture={wbgtOverlay.prefecture}
              spotName={wbgtOverlay.spotName}
              wbgtC={wbgtOverlay.wbgtC}
              level={wbgtOverlay.level}
              levelLabel={wbgtOverlay.levelLabel}
              showSpotName={wbgtOverlay.showSpotName}
              showLevelLabel={wbgtOverlay.showLevelLabel}
              showCredit={wbgtOverlay.showCredit}
              scale={wbgtOverlay.scale * 0.5}
              unit="em"
            />
          </div>
        )}

        <div className="absolute left-2 top-2 rounded bg-black/60 px-2 py-0.5 text-[10px] text-white">
          {(step % len) + 1} / {len} · {isVideo ? '🎬' : '🖼️'} {current?.title}
        </div>
      </div>

      {/* 動画シークバー。videoDur が未取得 (再生前) でも表示だけはしておく。 */}
      {isVideo && (
        <div className="flex items-center gap-2 text-[11px] text-neutral-600">
          <span className="w-9 shrink-0 tabular-nums">{fmtClock(videoTime)}</span>
          <input
            type="range"
            min={0}
            max={videoDur > 0 ? videoDur : 100}
            step={0.1}
            disabled={videoDur <= 0}
            value={videoDur > 0 ? Math.min(videoTime, videoDur) : 0}
            onChange={(e) => {
              const t = Number(e.target.value);
              setVideoTime(t);
              const v = videoRef.current;
              if (v) v.currentTime = t;
            }}
            onPointerDown={() => setSeeking(true)}
            onPointerUp={() => setSeeking(false)}
            className="flex-1 cursor-pointer accent-brand-600 disabled:cursor-default disabled:opacity-50"
          />
          <span className="w-9 shrink-0 text-right tabular-nums">{fmtClock(videoDur)}</span>
        </div>
      )}

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setPlaying((p) => !p)}
          className="rounded-md bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700"
        >
          {playing ? '■ 停止' : '▶ 再生'}
        </button>
        <button
          type="button"
          onClick={() => {
            setStep(0);
            setPlaying(false);
            setVideoTime(0);
          }}
          className="rounded-md border border-neutral-300 px-3 py-1.5 text-xs hover:bg-neutral-50"
        >
          先頭に戻す
        </button>
        <button
          type="button"
          onClick={advance}
          className="rounded-md border border-neutral-300 px-3 py-1.5 text-xs hover:bg-neutral-50"
        >
          次へ ⏭
        </button>
      </div>
    </div>
  );
}
