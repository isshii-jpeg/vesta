'use client';

import { DimensionHint } from '@/components/dimension-hint';
import { useState } from 'react';
import {
  formatBytes,
  readVideoDurationSec,
  readMediaDimensions,
  uploadMediaFile,
  type UploadProgress,
} from '@/lib/client-upload';
import { MAX_DURATION_SEC, MAX_UPLOAD_BYTES, formatDuration } from '@/lib/media-limits';
import { prepareAssetUpload, finalizeAssetUpload } from './actions';

const MAX_BYTES = MAX_UPLOAD_BYTES;

export type PlaylistOption = { id: string; name: string };

type Status =
  | { kind: 'idle' }
  | { kind: 'preparing' }
  | { kind: 'uploading'; progress: UploadProgress | null }
  | { kind: 'finalizing' }
  | { kind: 'done' }
  | { kind: 'error'; message: string };

export function AssetUploadForm({
  playlists,
  defaultPlaylistId,
  defaultFolderId,
  folderLabel,
  compact = false,
  restricted = false,
  onUploaded,
}: {
  // 制限モードの施設: 画像の秒数は 5〜30 秒の選択肢
  restricted?: boolean;
  playlists: PlaylistOption[];
  defaultPlaylistId?: string | null;
  defaultFolderId?: string | null;
  folderLabel?: string | null;
  compact?: boolean;
  onUploaded?: (adId: string) => void;
}) {
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [fileType, setFileType] = useState<'video' | 'image' | null>(null);
  // 動画はファイルから実尺を読んで入れる (60 分動画の秒数を手で入れさせない)
  const [videoSec, setVideoSec] = useState<number | null>(null);
  const [dims, setDims] = useState<{ widthPx: number; heightPx: number } | null>(null);

  async function onSubmit(formData: FormData) {
    setStatus({ kind: 'idle' });
    const file = formData.get('file');
    const title = String(formData.get('title') ?? '').trim();
    const durationSec = Number(formData.get('durationSec') ?? 0);
    const addToPlaylistId = (() => {
      const v = String(formData.get('addToPlaylistId') ?? '');
      return v === '' ? null : v;
    })();

    if (!(file instanceof File) || file.size === 0) {
      setStatus({ kind: 'error', message: 'ファイルを選択してください' });
      return;
    }
    if (file.size > MAX_BYTES) {
      setStatus({
        kind: 'error',
        message: `ファイルサイズが上限 ${formatBytes(MAX_BYTES)} を超えています`,
      });
      return;
    }
    if (!title || !durationSec) {
      setStatus({ kind: 'error', message: 'タイトルと表示秒数を入力してください' });
      return;
    }

    try {
      setStatus({ kind: 'preparing' });
      const prep = await prepareAssetUpload(file.name, file.type, file.size);
      const { objectPath } = prep;

      setStatus({ kind: 'uploading', progress: null });
      await uploadMediaFile(prep, file, (progress) =>
        setStatus({ kind: 'uploading', progress }),
      );

      setStatus({ kind: 'finalizing' });
      const { adId } = await finalizeAssetUpload({
        objectPath,
        title,
        durationSec,
        mimeType: file.type,
        sizeBytes: file.size,
        addToPlaylistId: defaultPlaylistId ?? addToPlaylistId,
        folderId: defaultFolderId ?? null,
        ...(dims ?? {}),
      });
      setStatus({ kind: 'done' });
      onUploaded?.(adId);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes('NEXT_REDIRECT')) return;
      setStatus({ kind: 'error', message: msg });
    }
  }

  const busy =
    status.kind === 'preparing' ||
    status.kind === 'uploading' ||
    status.kind === 'finalizing';
  const statusText: Partial<Record<Status['kind'], string>> = {
    preparing: 'サーバ準備中...',
    uploading:
      status.kind === 'uploading' && status.progress && status.progress.total > 0
        ? `アップロード中... ${Math.floor((status.progress.loaded / status.progress.total) * 100)}% (${formatBytes(
            status.progress.loaded,
          )} / ${formatBytes(status.progress.total)})`
        : 'アップロード中...',
    finalizing: '保存中...',
    done: '✓ アップロード完了',
  };

  return (
    <form
      action={onSubmit}
      className={
        compact
          ? 'space-y-3 rounded-lg border border-dashed border-neutral-300 bg-neutral-50 p-4'
          : 'space-y-4 rounded-lg border border-neutral-200 bg-white p-6'
      }
    >
      {!compact && (
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-lg font-semibold">新規アセットをアップロード</h2>
          {folderLabel && (
            <span className="text-xs text-neutral-500">
              保存先: <span className="font-medium text-neutral-700">{folderLabel}</span>
            </span>
          )}
        </div>
      )}
      <label className="block">
        <span className="text-sm font-medium">タイトル</span>
        <input
          name="title"
          required
          disabled={busy}
          className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600 disabled:bg-neutral-50"
        />
      </label>

      <label className="block">
        <span className="text-sm font-medium">
          素材ファイル (mp4 / webm / png / jpeg / webp / 最大 {formatBytes(MAX_BYTES)})
        </span>
        <input
          name="file"
          type="file"
          required
          disabled={busy}
          accept="video/mp4,video/webm,image/png,image/jpeg,image/webp"
          onChange={(e) => {
            const f = e.target.files?.[0];
            setVideoSec(null);
            setDims(null);
            if (!f) return setFileType(null);
            void readMediaDimensions(f).then(setDims);
            if (f.type.startsWith('video/')) {
              setFileType('video');
              void readVideoDurationSec(f).then(setVideoSec);
            }
            else if (f.type.startsWith('image/')) setFileType('image');
            else setFileType(null);
          }}
          className="mt-1 block w-full text-sm disabled:opacity-60"
        />
        <DimensionHint dims={dims} />
      </label>

      <label className="block">
        <span className="text-sm font-medium">
          {fileType === 'image' ? '表示秒数 (画像)' : '再生秒数'}
        </span>
        {restricted && fileType === 'image' ? (
          <select
            name="durationSec"
            required
            disabled={busy}
            defaultValue={10}
            className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
          >
            {[5, 10, 15, 20, 30].map((sec) => (
              <option key={sec} value={sec}>
                {sec} 秒
              </option>
            ))}
          </select>
        ) : (
        <input
          name="durationSec"
          type="number"
          required
          disabled={busy}
          min={1}
          max={MAX_DURATION_SEC}
          // 動画は読み取った実尺を入れる。key で読み取り後に入れ直す
          key={`${fileType}-${videoSec ?? ''}`}
          defaultValue={fileType === 'image' ? 5 : (videoSec ?? 15)}
          className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600 disabled:bg-neutral-50"
        />
        )}
        {fileType === 'video' && (
          <span className="mt-1 block text-xs text-neutral-500">
            {videoSec !== null
              ? `ファイルから読み取った長さ: ${formatDuration(videoSec)} (${videoSec} 秒)。10 分を超える動画は登録後にサーバが CM 位置を解析します`
              : '動画の実尺と合わせるのが基本ですが、プレイリストでも上書き可能です'}
          </span>
        )}
      </label>

      {!compact && !defaultPlaylistId && playlists.length > 0 && (
        <label className="block">
          <span className="text-sm font-medium">アップロード後にプレイリストへ追加 (任意)</span>
          <select
            name="addToPlaylistId"
            disabled={busy}
            defaultValue=""
            className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600 disabled:bg-neutral-50"
          >
            <option value="">— 追加しない —</option>
            {playlists.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}

      {status.kind === 'error' && (
        <p className="rounded bg-brand-50 p-2 text-sm text-brand-700">{status.message}</p>
      )}
      {statusText[status.kind] && (
        <div className="flex items-center gap-2 text-sm text-neutral-600">
          {busy && (
            <div className="h-3 w-3 animate-spin rounded-full border-2 border-brand-600 border-t-transparent" />
          )}
          <span className={status.kind === 'done' ? 'text-emerald-700' : ''}>
            {statusText[status.kind]}
          </span>
        </div>
      )}

      <button
        type="submit"
        disabled={busy}
        className="rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60"
      >
        {busy ? '送信中...' : compact ? 'アップロードして追加' : 'アップロード'}
      </button>
    </form>
  );
}
