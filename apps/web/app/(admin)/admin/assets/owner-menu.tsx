'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { assignAdOwner } from './actions';

export type OwnerOption = { id: string; email: string; role: 'ADMIN' | 'LOCAL_ADMIN' };

// グローバル管理者用: アセット (Ad) の担当 (createdById) を変更するメニュー。
// 「ボタンクリック → ドロップダウン → ユーザー選択 → サーバアクション」のフロー。
export function OwnerMenu({
  adId,
  currentOwnerId,
  candidates,
}: {
  adId: string;
  currentOwnerId: string | null;
  candidates: OwnerOption[];
}) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  function assign(ownerId: string | null) {
    if (ownerId === currentOwnerId) {
      setOpen(false);
      return;
    }
    const fd = new FormData();
    if (ownerId) fd.set('ownerId', ownerId);
    startTransition(async () => {
      try {
        await assignAdOwner(adId, fd);
        router.refresh();
      } catch (e) {
        alert(e instanceof Error ? e.message : '担当変更に失敗しました');
      } finally {
        setOpen(false);
      }
    });
  }

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={pending}
        className="rounded p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 disabled:opacity-50"
        title="担当を割り当て"
      >
        👤
      </button>
      {open && (
        <div className="absolute right-0 top-full z-20 mt-1 w-64 rounded-md border border-neutral-200 bg-white shadow-lg">
          <button
            type="button"
            onClick={() => assign(null)}
            className={
              'block w-full px-3 py-2 text-left text-xs hover:bg-neutral-50 ' +
              (currentOwnerId === null ? 'bg-neutral-50 font-medium' : '')
            }
          >
            未割当 (グローバル管理者のみ)
          </button>
          <div className="border-t border-neutral-100" />
          {candidates.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => assign(c.id)}
              className={
                'block w-full truncate px-3 py-2 text-left text-xs hover:bg-neutral-50 ' +
                (currentOwnerId === c.id ? 'bg-neutral-50 font-medium' : '')
              }
            >
              {c.email}
              <span className="ml-1 text-[10px] text-neutral-500">
                ({c.role === 'ADMIN' ? 'グローバル' : 'ローカル'})
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
