'use client';

// ローカル管理者ダッシュボードの「クイック公開」カード。
// 1. ファイル選択 (ドラッグ&ドロップ対応)
// 2. タイトル + 画像の表示秒数
// 3. 公開先端末をチェックボックスで選択 (全選択あり)
// 4. ボタン1発で アップロード → Ad 作成 → 自動プレイリスト追加 → 端末割当 まで完結

import { DimensionHint } from '@/components/dimension-hint';
import { useMemo, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  formatBytes,
  readVideoDurationSec,
  readMediaDimensions,
  uploadMediaFile,
  type UploadProgress,
} from '@/lib/client-upload';
import { MAX_UPLOAD_BYTES, formatDuration, isLongVideo } from '@/lib/media-limits';
import { prepareLocalUpload, quickPublishToDevices } from './local-actions';
import { DAYPARTS, DAYPART_LABEL, jstDateToDate, type DaypartValue } from '@/lib/dayparts';
import { NoticeTemplateMaker } from './notice-template';

const UNCATEGORIZED_AREA = '__uncategorized__';

const MAX_BYTES = MAX_UPLOAD_BYTES;

export type QuickPublishDevice = {
  id: string;
  name: string;
  location: string | null;
  area: string | null;
  online: boolean;
};

type Status =
  | { kind: 'idle' }
  | { kind: 'preparing' }
  | { kind: 'uploading'; progress: UploadProgress | null }
  | { kind: 'finalizing' }
  | { kind: 'done'; attachedCount: number; title: string }
  | { kind: 'error'; message: string };

const IMAGE_DURATIONS = [5, 10, 15, 20, 30];

export function QuickPublishCard({
  devices,
  restricted = false,
  daypartRanges,
}: {
  devices: QuickPublishDevice[];
  // 制限モードの施設: 時間帯・掲載期間・公開前の確認・お知らせテンプレートを出す
  restricted?: boolean;
  daypartRanges?: Record<Exclude<DaypartValue, 'ALL'>, string>;
}) {
  const [daypartWeekday, setDaypartWeekday] = useState<DaypartValue>('ALL');
  const [daypartWeekend, setDaypartWeekend] = useState<DaypartValue>('ALL');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [confirmNoOtherAds, setConfirmNoOtherAds] = useState(false);
  const [confirmRights, setConfirmRights] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [duration, setDuration] = useState(10);
  // 動画の実尺 (ファイルから読む)。読めなければ null → サーバの解析で測り直す
  const [videoSec, setVideoSec] = useState<number | null>(null);
  const [dims, setDims] = useState<{ widthPx: number; heightPx: number } | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set(devices.map((d) => d.id)));
  const [areaFilter, setAreaFilter] = useState<string>('__all__');
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [dragOver, setDragOver] = useState(false);
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);

  const isVideo = file?.type.startsWith('video/');
  const canPublish =
    !!file &&
    title.trim().length > 0 &&
    selectedIds.size > 0 &&
    status.kind === 'idle' &&
    (!restricted || (confirmNoOtherAds && confirmRights));

  // エリア一覧 (重複除去 + ソート、未設定をまとめる用キーを別途)
  const areaOptions = useMemo(() => {
    const set = new Set<string>();
    let hasUncategorized = false;
    for (const d of devices) {
      if (d.area) set.add(d.area);
      else hasUncategorized = true;
    }
    const arr = Array.from(set).sort((a, b) => a.localeCompare(b, 'ja'));
    return { areas: arr, hasUncategorized };
  }, [devices]);

  // 現在のフィルタを通った可視デバイス
  const visibleDevices = useMemo(() => {
    if (areaFilter === '__all__') return devices;
    if (areaFilter === UNCATEGORIZED_AREA) return devices.filter((d) => !d.area);
    return devices.filter((d) => d.area === areaFilter);
  }, [devices, areaFilter]);

  // エリアでグルーピング (表示用)
  const groupedDevices = useMemo(() => {
    const map = new Map<string, QuickPublishDevice[]>();
    for (const d of visibleDevices) {
      const key = d.area ?? UNCATEGORIZED_AREA;
      const arr = map.get(key) ?? [];
      arr.push(d);
      map.set(key, arr);
    }
    return Array.from(map.entries()).sort(([a], [b]) => {
      if (a === UNCATEGORIZED_AREA) return 1;
      if (b === UNCATEGORIZED_AREA) return -1;
      return a.localeCompare(b, 'ja');
    });
  }, [visibleDevices]);

  // 可視範囲内で何台選ばれているか
  const visibleSelectedCount = visibleDevices.filter((d) => selectedIds.has(d.id)).length;

  function pickFile(f: File) {
    if (f.size > MAX_BYTES) {
      setStatus({
        kind: 'error',
        message: `ファイルサイズが上限 ${formatBytes(MAX_BYTES)} を超えています`,
      });
      return;
    }
    setFile(f);
    setTitle((prev) => prev || f.name.replace(/\.[^.]+$/, ''));
    setStatus({ kind: 'idle' });
    setVideoSec(null);
    if (f.type.startsWith('video/')) void readVideoDurationSec(f).then(setVideoSec);
    setDims(null);
    void readMediaDimensions(f).then(setDims);
  }

  function reset() {
    setFile(null);
    setTitle('');
    setStatus({ kind: 'idle' });
    setConfirmNoOtherAds(false);
    setConfirmRights(false);
    if (inputRef.current) inputRef.current.value = '';
  }

  // 表示中 (フィルタ通過) の端末だけを対象にトグル。
  // 全部選ばれてれば解除、それ以外は全部選択。フィルタ外の選択状態は保持。
  function toggleAllVisible() {
    const allVisibleSelected = visibleDevices.every((d) => selectedIds.has(d.id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const d of visibleDevices) next.delete(d.id);
      } else {
        for (const d of visibleDevices) next.add(d.id);
      }
      return next;
    });
  }

  function toggleOne(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function publish() {
    if (!file || !canPublish) return;
    try {
      setStatus({ kind: 'preparing' });
      const prep = await prepareLocalUpload(file.name, file.type, file.size);
      const { objectPath } = prep;

      setStatus({ kind: 'uploading', progress: null });
      await uploadMediaFile(prep, file, (progress) =>
        setStatus({ kind: 'uploading', progress }),
      );

      setStatus({ kind: 'finalizing' });
      const result = await quickPublishToDevices({
        objectPath,
        title: title.trim(),
        // 動画は実尺 (以前は画像用の秒数がそのまま入っていた)。読めなければ 1 秒を仮置きし、
        // 長尺ならサーバの解析で実尺に直る。再生は動画の終わりまで (ended) なので影響しない。
        durationSec: file.type.startsWith('video/') ? (videoSec ?? 1) : duration,
        mimeType: file.type,
        sizeBytes: file.size,
        deviceIds: Array.from(selectedIds),
        ...(dims ?? {}),
        ...(restricted
          ? {
              daypartWeekday,
              daypartWeekend,
              startAt: startDate ? (jstDateToDate(startDate)?.toISOString() ?? null) : null,
              // 終了日はその日いっぱい流す
              endAt: endDate ? (jstDateToDate(endDate, true)?.toISOString() ?? null) : null,
              confirmNoOtherAds,
              confirmRights,
            }
          : {}),
      });
      setStatus({
        kind: 'done',
        attachedCount: result.attachedDeviceCount,
        title: title.trim(),
      });
      startTransition(() => router.refresh());
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes('NEXT_REDIRECT')) return;
      setStatus({ kind: 'error', message: msg });
    }
  }

  return (
    <section className="space-y-5 rounded-xl border border-neutral-200 bg-white p-6 shadow-sm">
      <header>
        <h2 className="text-lg font-semibold">今すぐ公開</h2>
        <p className="mt-1 text-sm text-neutral-600">
          動画 / 画像をアップロードして、選択した端末に即座に配信します。
        </p>
      </header>

      {/* Step 1: file picker */}
      {!file ? (
        <label
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const f = e.dataTransfer.files?.[0];
            if (f) pickFile(f);
          }}
          className={
            'flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-10 text-center transition ' +
            (dragOver
              ? 'border-brand-500 bg-brand-50'
              : 'border-neutral-300 bg-neutral-50 hover:border-neutral-400')
          }
        >
          <span className="text-3xl">📤</span>
          <span className="text-sm font-medium">クリックして選択 or ドラッグ&ドロップ</span>
          <span className="text-xs text-neutral-500">
            mp4 / webm / jpg / png / webp · 最大 {formatBytes(MAX_BYTES)} (60 分程度の動画も可)
          </span>
          <input
            ref={inputRef}
            type="file"
            accept="video/mp4,video/webm,image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) pickFile(f);
            }}
          />
        </label>
      ) : null}
      {!file && restricted && (
        <div className="-mt-2 text-sm">
          {templateOpen ? (
            <NoticeTemplateMaker
              onCancel={() => setTemplateOpen(false)}
              onDone={(f, name) => {
                setTemplateOpen(false);
                pickFile(f);
                setTitle(name);
              }}
            />
          ) : (
            <button
              type="button"
              onClick={() => setTemplateOpen(true)}
              className="text-brand-700 hover:underline"
            >
              📝 お知らせのテンプレートから画像を作る
            </button>
          )}
        </div>
      )}
      {file && (
        <div className="space-y-3 rounded-lg border border-neutral-200 bg-neutral-50 p-4">
          <div className="flex items-center justify-between gap-2 text-sm">
            <span className="truncate font-medium">
              {file.type.startsWith('video/') ? '🎬' : '🖼️'} {file.name}
            </span>
            <button
              type="button"
              onClick={reset}
              disabled={status.kind !== 'idle' && status.kind !== 'error' && status.kind !== 'done'}
              className="text-xs text-neutral-500 hover:text-brand-700 disabled:opacity-30"
            >
              別ファイルを選ぶ
            </button>
          </div>
          <DimensionHint dims={dims} />

          {/* Step 2: title + duration */}
          <label className="block">
            <span className="text-xs font-medium text-neutral-600">タイトル</span>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={200}
              className="mt-1 block w-full rounded border border-neutral-300 px-3 py-2 text-sm"
            />
          </label>

          {!isVideo && (
            <div>
              <span className="text-xs font-medium text-neutral-600">表示時間 (画像)</span>
              <div className="mt-1 flex flex-wrap gap-2">
                {IMAGE_DURATIONS.map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => setDuration(sec)}
                    className={
                      'rounded-md px-3 py-1.5 text-sm transition ' +
                      (duration === sec
                        ? 'bg-brand-600 text-white'
                        : 'bg-white text-neutral-700 ring-1 ring-neutral-300 hover:bg-neutral-100')
                    }
                  >
                    {sec}秒
                  </button>
                ))}
              </div>
            </div>
          )}
          {isVideo && (
            <p className="text-xs text-neutral-500">
              動画は最後まで再生されます
              {videoSec !== null && <> (長さ {formatDuration(videoSec)})</>}
              {file &&
                isLongVideo({ mediaType: 'VIDEO', durationSec: videoSec ?? 0, sizeBytes: file.size }) && (
                  <span className="mt-1 block text-neutral-600">
                    長尺動画として配信します: 端末はダウンロードを待たずに再生を始め、裏で保存します。
                    運営広告が有効な端末では、話の切れ目を自動で探して途中に広告が入ります。
                  </span>
                )}
            </p>
          )}

          {restricted && (
            <div className="space-y-3 border-t border-neutral-200 pt-3">
              <div className="grid gap-3 sm:grid-cols-2">
                {(
                  [
                    ['平日に流す時間帯', daypartWeekday, setDaypartWeekday],
                    ['土日に流す時間帯', daypartWeekend, setDaypartWeekend],
                  ] as const
                ).map(([label, value, set]) => (
                  <label key={label} className="block">
                    <span className="text-xs font-medium text-neutral-600">{label}</span>
                    <select
                      value={value}
                      onChange={(e) => set(e.target.value as DaypartValue)}
                      className="mt-1 block w-full rounded border border-neutral-300 px-2 py-1.5 text-sm"
                    >
                      {DAYPARTS.map((d) => (
                        <option key={d} value={d}>
                          {DAYPART_LABEL[d]}
                          {d !== 'ALL' && daypartRanges ? ` (${daypartRanges[d]})` : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
                <label className="block">
                  <span className="text-xs font-medium text-neutral-600">公開する日 (空欄 = すぐ)</span>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="mt-1 block w-full rounded border border-neutral-300 px-2 py-1.5 text-sm"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-neutral-600">掲載を終える日 (空欄 = 終わりなし)</span>
                  <input
                    type="date"
                    value={endDate}
                    min={startDate || undefined}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="mt-1 block w-full rounded border border-neutral-300 px-2 py-1.5 text-sm"
                  />
                </label>
              </div>
              <p className="text-xs text-neutral-500">
                掲載を終える日は、その日の閉店まで流れます。終わる 3 日前にこの画面でお知らせします。
              </p>
              <div className="space-y-1.5 rounded-md bg-amber-50 p-3 text-sm text-amber-900">
                <p className="text-xs font-semibold">公開前の確認</p>
                <label className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    checked={confirmNoOtherAds}
                    onChange={(e) => setConfirmNoOtherAds(e.target.checked)}
                    className="mt-0.5 h-4 w-4"
                  />
                  <span>他社の広告ではなく、この施設のお知らせ・案内です</span>
                </label>
                <label className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    checked={confirmRights}
                    onChange={(e) => setConfirmRights(e.target.checked)}
                    className="mt-0.5 h-4 w-4"
                  />
                  <span>写真・イラスト・音楽は使ってよいものだけで、写っている人の了解も取っています</span>
                </label>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Step 3: device picker (エリアでフィルタ + グループ表示) */}
      <div className="rounded-lg border border-neutral-200 p-4">
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm font-medium">公開先端末</span>
          <div className="flex items-center gap-3 text-xs">
            <label className="flex items-center gap-1.5 text-neutral-600">
              <span>エリア:</span>
              <select
                value={areaFilter}
                onChange={(e) => setAreaFilter(e.target.value)}
                className="rounded border border-neutral-300 px-2 py-0.5"
              >
                <option value="__all__">すべて</option>
                {areaOptions.areas.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
                {areaOptions.hasUncategorized && (
                  <option value={UNCATEGORIZED_AREA}>(エリア未設定)</option>
                )}
              </select>
            </label>
            <button
              type="button"
              onClick={toggleAllVisible}
              disabled={visibleDevices.length === 0}
              className="text-brand-700 hover:underline disabled:opacity-40"
            >
              {visibleSelectedCount === visibleDevices.length ? '表示中を解除' : '表示中を全選択'}
            </button>
          </div>
        </div>

        {devices.length === 0 ? (
          <p className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
            割り当てられた端末がありません。グローバル管理者に端末を担当割当してもらってください。
          </p>
        ) : visibleDevices.length === 0 ? (
          <p className="mt-3 rounded-md bg-neutral-50 px-3 py-2 text-xs text-neutral-600">
            このエリアの端末はありません。
          </p>
        ) : (
          <div className="mt-3 max-h-80 space-y-3 overflow-y-auto">
            {groupedDevices.map(([areaKey, group]) => (
              <div key={areaKey}>
                <div className="flex items-center justify-between px-1 pb-1 text-[11px] uppercase tracking-wider text-neutral-500">
                  <span>{areaKey === UNCATEGORIZED_AREA ? 'エリア未設定' : areaKey}</span>
                  <span>{group.filter((d) => selectedIds.has(d.id)).length} / {group.length}</span>
                </div>
                <ul className="space-y-1">
                  {group.map((d) => (
                    <li key={d.id}>
                      <label className="flex cursor-pointer items-center gap-3 rounded-md border border-neutral-200 bg-white px-3 py-2 text-sm hover:bg-neutral-50">
                        <input
                          type="checkbox"
                          checked={selectedIds.has(d.id)}
                          onChange={() => toggleOne(d.id)}
                          className="h-4 w-4 rounded border-neutral-300"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium">
                            {d.location || d.name}
                          </div>
                          {d.location && (
                            <div className="truncate text-xs text-neutral-500">
                              {d.name}
                            </div>
                          )}
                        </div>
                        <span
                          className={
                            'rounded px-1.5 py-0.5 text-[10px] font-medium ' +
                            (d.online
                              ? 'bg-emerald-100 text-emerald-700'
                              : 'bg-neutral-100 text-neutral-600')
                          }
                        >
                          {d.online ? 'ONLINE' : 'OFFLINE'}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}

        {selectedIds.size > 0 && (
          <p className="mt-2 text-right text-xs text-neutral-500">
            選択中: {selectedIds.size} 台 (全 {devices.length} 台中)
          </p>
        )}
      </div>

      {/* Status + publish button */}
      {status.kind === 'error' && (
        <div className="rounded-md border border-brand-300 bg-brand-50 px-3 py-2 text-sm text-brand-800">
          {status.message}
        </div>
      )}
      {status.kind === 'done' && (
        <div className="rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          ✓ 「{status.title}」を {status.attachedCount} 台の端末に公開しました
        </div>
      )}
      {(status.kind === 'preparing' || status.kind === 'uploading' || status.kind === 'finalizing') && (
        <div className="rounded-md border border-neutral-300 bg-neutral-50 px-3 py-2 text-sm text-neutral-700">
          {status.kind === 'preparing' && '署名 URL を発行中…'}
          {status.kind === 'uploading' && (
            <UploadProgressText progress={status.progress} />
          )}
          {status.kind === 'finalizing' && '端末に配信中…'}
        </div>
      )}

      <button
        type="button"
        onClick={publish}
        disabled={!canPublish || pending}
        className="w-full rounded-lg bg-brand-600 px-4 py-3 text-base font-semibold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-40"
      >
        🚀 今すぐ公開 ({selectedIds.size} 台)
      </button>
    </section>
  );
}

function UploadProgressText({ progress }: { progress: UploadProgress | null }) {
  if (!progress || progress.total === 0) return <>アップロード中…</>;
  const pct = Math.floor((progress.loaded / progress.total) * 100);
  return (
    <span className="block">
      アップロード中… {pct}% ({formatBytes(progress.loaded)} / {formatBytes(progress.total)})
      <span className="mt-1 block h-1.5 overflow-hidden rounded bg-neutral-200">
        <span className="block h-full bg-brand-600 transition-all" style={{ width: `${pct}%` }} />
      </span>
    </span>
  );
}
