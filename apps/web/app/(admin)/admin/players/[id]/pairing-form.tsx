'use client';

import { useActionState } from 'react';
import { pairPlayer, type PairState } from '../actions';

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
