'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { updateEditorPlayers, removeEditor, resetEditorPassword } from './actions';
import { displayLoginName } from '@/lib/store-login';
import { SubmitButton } from '@/components/submit-button';

type Player = { id: string; name: string; location: string | null };

export function EditorRow({
  editor,
  allPlayers,
  playerNameById,
  showParentColumn,
}: {
  editor: {
    id: string;
    email: string;
    createdAt: Date;
    assignedPlayerIds: string[];
    parentAdminEmail: string | null;
  };
  allPlayers: Player[];
  playerNameById: Map<string, string>;
  showParentColumn: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [resettingPw, setResettingPw] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(editor.assignedPlayerIds));
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const loginName = displayLoginName(editor.email);

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const onDelete = () => {
    if (!confirm(`店舗管理者 ${loginName} を削除します。よろしいですか?`)) return;
    startTransition(async () => {
      try {
        await removeEditor(editor.id);
        router.refresh();
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg.includes('NEXT_REDIRECT')) return;
        alert(msg);
      }
    });
  };

  return (
    <li className="py-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="truncate text-sm font-medium">{loginName}</div>
          <div className="text-xs text-neutral-500">
            {new Date(editor.createdAt).toLocaleDateString('ja-JP')} 招待 ·{' '}
            {editor.assignedPlayerIds.length} 台担当
            {showParentColumn && editor.parentAdminEmail && (
              <span className="ml-2">· 親: {editor.parentAdminEmail}</span>
            )}
          </div>
          {!editing && editor.assignedPlayerIds.length > 0 && (
            <div className="mt-1 flex flex-wrap gap-1">
              {editor.assignedPlayerIds.slice(0, 6).map((pid) => (
                <span
                  key={pid}
                  className="rounded bg-neutral-100 px-2 py-0.5 text-[10px] text-neutral-700"
                >
                  {playerNameById.get(pid) ?? '(削除済み)'}
                </span>
              ))}
              {editor.assignedPlayerIds.length > 6 && (
                <span className="text-[10px] text-neutral-500">
                  +{editor.assignedPlayerIds.length - 6}
                </span>
              )}
            </div>
          )}
        </div>
        <div className="flex shrink-0 gap-2 text-xs">
          {!editing && (
            <>
              <button
                type="button"
                onClick={() => setEditing(true)}
                className="rounded border border-neutral-300 px-3 py-1 hover:bg-neutral-50"
              >
                担当端末を変更
              </button>
              <button
                type="button"
                onClick={() => setResettingPw((v) => !v)}
                className="rounded border border-neutral-300 px-3 py-1 hover:bg-neutral-50"
              >
                パスワード再設定
              </button>
              <button
                type="button"
                onClick={onDelete}
                disabled={pending}
                className="rounded border border-brand-300 px-3 py-1 text-brand-700 hover:bg-brand-50 disabled:opacity-40"
              >
                {pending ? '削除中…' : '削除'}
              </button>
            </>
          )}
          {editing && (
            <button
              type="button"
              onClick={() => {
                setSelected(new Set(editor.assignedPlayerIds));
                setEditing(false);
              }}
              className="rounded border border-neutral-300 px-3 py-1 hover:bg-neutral-50"
            >
              キャンセル
            </button>
          )}
        </div>
      </div>

      {resettingPw && !editing && (
        <form
          action={resetEditorPassword.bind(null, editor.id)}
          className="mt-3 flex flex-wrap items-end gap-3 rounded-lg border border-neutral-200 bg-neutral-50 p-3"
        >
          <label className="block">
            <span className="text-xs font-medium">新しいパスワード</span>
            <input
              type="text"
              name="password"
              required
              minLength={8}
              maxLength={72}
              placeholder="8 文字以上"
              autoComplete="off"
              className="mt-1 block w-64 rounded-md border border-neutral-300 px-3 py-1.5 font-mono text-sm"
            />
          </label>
          <SubmitButton size="sm" pendingText="設定中…">再設定</SubmitButton>
          <span className="text-xs text-neutral-500">
            設定後、新しいパスワードを店舗に伝えてください。
          </span>
        </form>
      )}

      {editing && (
        <form
          action={updateEditorPlayers.bind(null, editor.id)}
          className="mt-3 space-y-2 rounded-lg border border-neutral-200 bg-neutral-50 p-3"
        >
          <ul className="max-h-56 space-y-1 overflow-y-auto">
            {allPlayers.map((p) => (
              <li key={p.id}>
                <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-white">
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
          <SubmitButton size="sm" pendingText="保存中…">保存</SubmitButton>
        </form>
      )}
    </li>
  );
}
