'use client';

import { useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { prepareAdUpload, finalizeAdUpload } from '../actions';

const MAX_BYTES = 200 * 1024 * 1024; // 200MB (Storage bucket と揃える)

export type CampaignOption = { id: string; name: string };

type Status =
  | { kind: 'idle' }
  | { kind: 'preparing' }
  | { kind: 'uploading' }
  | { kind: 'finalizing' }
  | { kind: 'error'; message: string };

export function AdUploadForm({ campaigns }: { campaigns: CampaignOption[] }) {
  const [status, setStatus] = useState<Status>({ kind: 'idle' });

  async function onSubmit(formData: FormData) {
    setStatus({ kind: 'idle' });

    const file = formData.get('file');
    const title = String(formData.get('title') ?? '').trim();
    const durationSec = Number(formData.get('durationSec') ?? 0);
    const campaignIdRaw = String(formData.get('campaignId') ?? '');
    const campaignId = campaignIdRaw === '' ? null : campaignIdRaw;

    if (!(file instanceof File) || file.size === 0) {
      setStatus({ kind: 'error', message: 'ファイルを選択してください' });
      return;
    }
    if (file.size > MAX_BYTES) {
      setStatus({
        kind: 'error',
        message: `ファイルサイズが上限 ${Math.floor(MAX_BYTES / 1024 / 1024)}MB を超えています (実際: ${(file.size / 1024 / 1024).toFixed(1)}MB)`,
      });
      return;
    }
    if (!title || !durationSec) {
      setStatus({ kind: 'error', message: 'タイトルと再生秒数を入力してください' });
      return;
    }

    try {
      // 1. Server: 署名付き Upload URL を発行
      setStatus({ kind: 'preparing' });
      const { objectPath, token } = await prepareAdUpload(file.name, file.type, file.size);

      // 2. Browser: Supabase Storage に直接 PUT
      setStatus({ kind: 'uploading' });
      const supabase = createClient();
      const { error: upErr } = await supabase.storage
        .from('ads')
        .uploadToSignedUrl(objectPath, token, file, { contentType: file.type });
      if (upErr) {
        setStatus({ kind: 'error', message: `アップロード失敗: ${upErr.message}` });
        return;
      }

      // 3. Server: metadata を渡して Ad レコード作成 → /advertiser/ads に redirect
      setStatus({ kind: 'finalizing' });
      await finalizeAdUpload({
        objectPath,
        title,
        durationSec,
        mimeType: file.type,
        campaignId,
      });
    } catch (e) {
      // finalizeAdUpload の redirect も例外として throw されるが、
      // NEXT_REDIRECT は Next.js が処理するので無視
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes('NEXT_REDIRECT')) return;
      setStatus({ kind: 'error', message: msg });
    }
  }

  const busy = status.kind !== 'idle' && status.kind !== 'error';
  const statusText: Record<Status['kind'], string | null> = {
    idle: null,
    preparing: 'サーバ準備中...',
    uploading: 'アップロード中...',
    finalizing: '保存中...',
    error: null,
  };

  return (
    <form action={onSubmit} className="space-y-4 rounded-lg border border-neutral-200 bg-white p-6">
      <label className="block">
        <span className="text-sm font-medium">タイトル</span>
        <input
          name="title"
          required
          disabled={busy}
          className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600 disabled:bg-neutral-50"
        />
      </label>
      <label className="block">
        <span className="text-sm font-medium">キャンペーン (任意)</span>
        <select
          name="campaignId"
          disabled={busy}
          defaultValue=""
          className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600 disabled:bg-neutral-50"
        >
          <option value="">— 紐付けない (独立広告) —</option>
          {campaigns.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <span className="mt-1 block text-xs text-neutral-500">
          紐付けると予算/期間/スケジュールの制御を受けます
        </span>
      </label>
      <label className="block">
        <span className="text-sm font-medium">再生秒数</span>
        <input
          name="durationSec"
          type="number"
          required
          disabled={busy}
          min={1}
          max={600}
          defaultValue={15}
          className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600 disabled:bg-neutral-50"
        />
      </label>
      <label className="block">
        <span className="text-sm font-medium">
          素材ファイル (mp4 / webm / png / jpeg / webp / 最大 {Math.floor(MAX_BYTES / 1024 / 1024)}MB)
        </span>
        <input
          name="file"
          type="file"
          required
          disabled={busy}
          accept="video/mp4,video/webm,image/png,image/jpeg,image/webp"
          className="mt-1 block w-full text-sm disabled:opacity-60"
        />
      </label>

      {status.kind === 'error' && (
        <p className="rounded bg-brand-50 p-2 text-sm text-brand-700">{status.message}</p>
      )}
      {statusText[status.kind] && (
        <div className="flex items-center gap-2 text-sm text-neutral-600">
          <div className="h-3 w-3 animate-spin rounded-full border-2 border-brand-600 border-t-transparent" />
          {statusText[status.kind]}
        </div>
      )}

      <button
        type="submit"
        disabled={busy}
        className="rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60"
      >
        {busy ? '送信中...' : 'アップロードして審査依頼'}
      </button>
    </form>
  );
}
