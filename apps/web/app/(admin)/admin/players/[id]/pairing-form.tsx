'use client';

import { useActionState, useState } from 'react';
import {
  issuePlayerSetupCode,
  pairPlayer,
  type PairState,
  type SetupCodeState,
} from '../actions';

// 端末のセットアップ画面に出ている 6 桁コードを入れて、その画面をこの端末として動かす。
export function PairingForm({ playerId }: { playerId: string }) {
  const [state, action, pending] = useActionState<PairState, FormData>(
    pairPlayer.bind(null, playerId),
    null,
  );
  return (
    <form action={action} className="mt-4 space-y-2">
      <div className="flex gap-2">
        <input
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          placeholder="123456"
          maxLength={7}
          required
          className="w-40 rounded-md border border-neutral-300 px-3 py-2 font-mono text-lg tracking-widest"
        />
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-brand-700 px-4 py-2 text-sm font-medium text-white hover:bg-brand-800 disabled:opacity-50"
        >
          {pending ? '紐付け中…' : '紐付ける'}
        </button>
      </div>
      {state && (
        <p className={`text-sm ${state.ok ? 'text-green-700' : 'text-brand-700'}`}>
          {state.message}
        </p>
      )}
    </form>
  );
}

// 応急用: 8 桁コードを発行して現地に送る。現地は好きなときにセットアップ画面へ入力すればよい。
export function SetupCodeIssuer({ playerId }: { playerId: string }) {
  const [state, action, pending] = useActionState<SetupCodeState, FormData>(
    () => issuePlayerSetupCode(playerId),
    null,
  );
  const [copied, setCopied] = useState(false);
  const code = state && 'code' in state ? state.code : null;
  const formatted = code ? `${code.slice(0, 4)} ${code.slice(4)}` : '';
  const message = code
    ? `テレビの「Player セットアップ」画面の「コードを入力」欄に、次の 8 桁を入れて「開始」を押してください。\n${formatted}\n(24 時間有効・1 回限り)`
    : '';

  return (
    <form action={action} className="mt-4 space-y-3">
      <button
        type="submit"
        disabled={pending}
        className="rounded-md border border-neutral-300 bg-white px-4 py-2 text-sm font-medium hover:bg-neutral-50 disabled:opacity-50"
      >
        {pending ? '発行中…' : code ? 'コードを発行し直す' : 'セットアップコードを発行'}
      </button>
      {state && 'error' in state && <p className="text-sm text-brand-700">{state.error}</p>}
      {code && state && 'expiresAt' in state && (
        <div className="rounded-md border border-neutral-200 bg-neutral-50 p-4">
          <p className="font-mono text-3xl font-bold tracking-widest">{formatted}</p>
          <p className="mt-1 text-xs text-neutral-600">
            {new Date(state.expiresAt).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })}{' '}
            まで有効・1 回限り。このページを離れると再表示できません。
          </p>
          <button
            type="button"
            onClick={async () => {
              await navigator.clipboard.writeText(message);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }}
            className="mt-3 rounded-md bg-brand-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-800"
          >
            {copied ? 'コピーしました' : '現地向けの案内文をコピー'}
          </button>
        </div>
      )}
    </form>
  );
}
