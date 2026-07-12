'use client';

import { useState } from 'react';
import { inviteEditor } from './actions';
import { SubmitButton } from '@/components/submit-button';

type Player = { id: string; name: string; location: string | null };

export function InviteEditorForm({ players }: { players: Player[] }) {
  const [selected, setSelected] = useState<Set<string>>(new Set());

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function toggleAll() {
    setSelected(selected.size === players.length ? new Set() : new Set(players.map((p) => p.id)));
  }

  return (
    <form action={inviteEditor} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className="text-sm font-medium">ログインID</span>
          <input
            type="text"
            name="loginId"
            required
            pattern="[a-zA-Z0-9][a-zA-Z0-9\-]{2,29}"
            title="英小文字/数字/ハイフン 3〜30 文字"
            placeholder="例: shibuya01"
            autoComplete="off"
            className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600"
          />
          <span className="mt-1 block text-xs text-neutral-500">
            英小文字/数字/ハイフン 3〜30 文字。店舗の人がログイン時に入力します。
          </span>
        </label>
        <label className="block">
          <span className="text-sm font-medium">パスワード</span>
          <input
            type="text"
            name="password"
            required
            minLength={8}
            maxLength={72}
            placeholder="8 文字以上"
            autoComplete="off"
            className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 font-mono text-sm focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600"
          />
          <span className="mt-1 block text-xs text-neutral-500">
            ここで決めたパスワードを ID と一緒に店舗へ伝えてください。
          </span>
        </label>
      </div>

      <div className="rounded-lg border border-neutral-200 p-3">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium">担当端末</span>
          <button
            type="button"
            onClick={toggleAll}
            className="text-xs text-brand-700 hover:underline"
          >
            {selected.size === players.length ? 'すべて解除' : 'すべて選択'}
          </button>
        </div>
        <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto">
          {players.map((p) => (
            <li key={p.id}>
              <label className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-2 text-sm hover:bg-neutral-50">
                <input
                  type="checkbox"
                  name="playerIds"
                  value={p.id}
                  checked={selected.has(p.id)}
                  onChange={() => toggle(p.id)}
                  className="h-4 w-4 rounded border-neutral-300"
                />
                <span className="flex-1 truncate">{p.name}</span>
                {p.location && (
                  <span className="truncate text-xs text-neutral-500">{p.location}</span>
                )}
              </label>
            </li>
          ))}
        </ul>
      </div>

      <SubmitButton disabled={selected.size === 0} pendingText="作成中…">
        店舗管理者を作成 ({selected.size} 台担当)
      </SubmitButton>
    </form>
  );
}
