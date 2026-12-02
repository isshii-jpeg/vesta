'use client';

import { useActionState, useState } from 'react';
import { SubmitButton } from '@/components/submit-button';
import { createLeadQr, updateLeadQr, type ActionState } from './actions';

type Initial = {
  id: string;
  name: string;
  placement: string;
  code: string;
  formId: string | null;
  targetUrl: string | null;
  playerId: string | null;
  isActive: boolean;
};

const INPUT = 'mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 text-sm';

export function QrSettingsForm({
  mode,
  forms,
  players,
  initial,
}: {
  mode: 'create' | 'edit';
  forms: { id: string; name: string }[];
  players: { id: string; name: string; location: string | null }[];
  initial?: Initial;
}) {
  const action = mode === 'edit' && initial ? updateLeadQr.bind(null, initial.id) : createLeadQr;
  const [state, formAction] = useActionState<ActionState, FormData>(action, {});
  const [dest, setDest] = useState<'form' | 'url'>(
    initial ? (initial.formId ? 'form' : initial.targetUrl ? 'url' : 'form') : forms.length ? 'form' : 'url',
  );

  return (
    <form action={formAction} className="space-y-3 text-sm">
      <label className="block">
        <span className="font-medium">名前</span>
        <input name="name" required maxLength={80} defaultValue={initial?.name} placeholder="例: 全施設サイネージ 2026/12" className={INPUT} />
      </label>
      <label className="block">
        <span className="font-medium">掲出先メモ</span>
        <input
          name="placement"
          maxLength={120}
          defaultValue={initial?.placement}
          placeholder="例: 全施設の挿入広告 / 渋谷校 受付 / 店頭チラシ"
          className={INPUT}
        />
      </label>
      <label className="block">
        <span className="font-medium">掲出する端末 (任意)</span>
        <select name="playerId" defaultValue={initial?.playerId ?? ''} className={INPUT}>
          <option value="">指定なし (複数の端末・チラシ等)</option>
          {players.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {p.location ? ` — ${p.location}` : ''}
            </option>
          ))}
        </select>
        <span className="mt-1 block text-xs text-neutral-500">施設ごとに別の QR を出すときに紐付けると、施設別の実績になります。</span>
      </label>

      <fieldset>
        <legend className="font-medium">遷移先</legend>
        <div className="mt-1 flex gap-4">
          <label className="flex items-center gap-1.5">
            <input type="radio" name="dest" value="form" checked={dest === 'form'} onChange={() => setDest('form')} disabled={forms.length === 0} />
            申し込みフォーム
          </label>
          <label className="flex items-center gap-1.5">
            <input type="radio" name="dest" value="url" checked={dest === 'url'} onChange={() => setDest('url')} />
            外部 URL (LP など)
          </label>
        </div>
        {dest === 'form' ? (
          <select name="formId" defaultValue={initial?.formId ?? forms[0]?.id ?? ''} className={INPUT}>
            {forms.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        ) : (
          <input name="targetUrl" type="url" defaultValue={initial?.targetUrl ?? ''} placeholder="https://matchup-lp.vercel.app" className={INPUT} />
        )}
        {dest === 'url' && (
          <span className="mt-1 block text-xs text-neutral-500">外部 URL の場合、読み取りは計測できますが申し込みは計測できません。</span>
        )}
      </fieldset>

      {mode === 'create' ? (
        <details className="text-xs text-neutral-600">
          <summary className="cursor-pointer">短縮 URL のコードを指定する (任意)</summary>
          <input name="code" maxLength={32} placeholder="空欄なら自動 (例: ad-winter)" className={INPUT} />
          <span className="mt-1 block">英小文字・数字・ハイフン。発行後は変更できません (掲出済みの QR が無効になるため)。</span>
        </details>
      ) : (
        <label className="flex items-center gap-2">
          <input type="checkbox" name="isActive" defaultChecked={initial?.isActive} className="h-4 w-4" />
          <span>有効 (オフにすると読み取っても「受付終了」の案内になり、計測もしません)</span>
        </label>
      )}

      {state.error && <p className="rounded bg-red-50 px-3 py-2 text-red-700">{state.error}</p>}
      {state.ok && <p className="rounded bg-green-50 px-3 py-2 text-green-700">保存しました</p>}
      <SubmitButton pendingText={mode === 'create' ? '発行中…' : '保存中…'}>{mode === 'create' ? 'QR を発行' : '保存'}</SubmitButton>
    </form>
  );
}
