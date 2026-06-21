'use client';

// ローカル管理者ダッシュボードの「クイック公開」カード。
// 1. ファイル選択 (ドラッグ&ドロップ対応)
// 2. タイトル + 画像の表示秒数
// 3. 公開先端末をチェックボックスで選択 (全選択あり)
// 4. ボタン1発で アップロード → Ad 作成 → 自動プレイリスト追加 → 端末割当 まで完結

import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { prepareLocalUpload, quickPublishToDevices } from './local-actions';

const MAX_BYTES = 50 * 1024 * 1024;

export type QuickPublishDevice = {
  id: string;
  name: string;
  location: string | null;
  online: boolean;
};

type Status =
  | { kind: 'idle' }
  | { kind: 'preparing' }
  | { kind: 'uploading' }
  | { kind: 'finalizing' }
  | { kind: 'done'; attachedCount: number; title: string }
  | { kind: 'error'; message: string };

const IMAGE_DURATIONS = [5, 10, 15, 20, 30];

export function QuickPublishCard({ devices }: { devices: QuickPublishDevice[] }) {
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [duration, setDuration] = useState(10);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set(devices.map((d) => d.id)));
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [dragOver, setDragOver] = useState(false);
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);

  const isVideo = file?.type.startsWith('video/');
  const canPublish = !!file && title.trim().length > 0 && selectedIds.size > 0 && status.kind === 'idle';

  function pickFile(f: File) {
    if (f.size > MAX_BYTES) {
      setStatus({
        kind: 'error',
        message: `ファイルサイズが上限 ${MAX_BYTES / 1024 / 1024}MB を超えています`,
      });
      return;
    }
    setFile(f);
    setTitle((prev) => prev || f.name.replace(/\.[^.]+$/, ''));
    setStatus({ kind: 'idle' });
  }

  function reset() {
    setFile(null);
    setTitle('');
    setStatus({ kind: 'idle' });
    if (inputRef.current) inputRef.current.value = '';
  }

  function toggleAll() {
    setSelectedIds(selectedIds.size === devices.length ? new Set() : new Set(devices.map((d) => d.id)));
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
      const { objectPath, token } = await prepareLocalUpload(file.name, file.type, file.size);

      setStatus({ kind: 'uploading' });
      const supabase = createClient();
      const { error: upErr } = await supabase.storage
        .from('ads')
        .uploadToSignedUrl(objectPath, token, file, { contentType: file.type });
      if (upErr) {
        setStatus({ kind: 'error', message: `アップロード失敗: ${upErr.message}` });
        return;
      }

      setStatus({ kind: 'finalizing' });
      const result = await quickPublishToDevices({
        objectPath,
        title: title.trim(),
        durationSec: duration,
        mimeType: file.type,
        deviceIds: Array.from(selectedIds),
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
            mp4 / webm / jpg / png / webp · 最大 {MAX_BYTES / 1024 / 1024}MB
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
      ) : (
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
              動画は最後まで再生されます (durationSec は自動)
            </p>
          )}
        </div>
      )}

      {/* Step 3: device picker */}
      <div className="rounded-lg border border-neutral-200 p-4">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium">公開先端末</span>
          <button
            type="button"
            onClick={toggleAll}
            className="text-xs text-brand-700 hover:underline"
          >
            {selectedIds.size === devices.length ? 'すべて解除' : 'すべて選択'}
          </button>
        </div>
        {devices.length === 0 ? (
          <p className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
            割り当てられた端末がありません。グローバル管理者に端末を担当割当してもらってください。
          </p>
        ) : (
          <ul className="mt-3 max-h-64 space-y-1 overflow-y-auto">
            {devices.map((d) => (
              <li key={d.id}>
                <label className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-2 text-sm hover:bg-neutral-50">
                  <input
                    type="checkbox"
                    checked={selectedIds.has(d.id)}
                    onChange={() => toggleOne(d.id)}
                    className="h-4 w-4 rounded border-neutral-300"
                  />
                  <span className="flex-1 truncate">{d.name}</span>
                  {d.location && (
                    <span className="truncate text-xs text-neutral-500">{d.location}</span>
                  )}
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
          {status.kind === 'uploading' && 'アップロード中…'}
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
