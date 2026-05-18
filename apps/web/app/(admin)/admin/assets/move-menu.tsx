'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { moveAdToFolder } from './actions';

export type MoveTarget = { id: string | null; label: string };

export function MoveMenu({
  adId,
  currentFolderId,
  targets,
  variant = 'button',
}: {
  adId: string;
  currentFolderId: string | null;
  targets: MoveTarget[];
  variant?: 'button' | 'icon';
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

  function move(folderId: string | null) {
    if (folderId === currentFolderId) {
      setOpen(false);
      return;
    }
    startTransition(async () => {
      try {
        await moveAdToFolder(adId, folderId);
        router.refresh();
      } catch (e) {
        alert(e instanceof Error ? e.message : '移動に失敗しました');
      } finally {
        setOpen(false);
      }
    });
  }

  return (
    <div ref={ref} className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        disabled={pending}
        className={
          variant === 'icon'
            ? 'rounded p-1 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800 disabled:opacity-50'
            : 'rounded border border-neutral-300 px-2 py-1 text-xs text-neutral-700 hover:bg-neutral-50 disabled:opacity-50'
        }
        title="フォルダに移動"
      >
        {variant === 'icon' ? '⋯' : pending ? '...' : '移動'}
      </button>
      {open && (
        <div className="absolute right-0 z-20 mt-1 max-h-72 w-60 overflow-y-auto rounded-md border border-neutral-200 bg-white py-1 text-xs shadow-lg">
          {targets.map((t) => (
            <button
              key={t.id ?? '__null__'}
              type="button"
              onClick={() => move(t.id)}
              className={
                'flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-neutral-50 ' +
                (currentFolderId === t.id ? 'font-semibold text-brand-700' : '')
              }
            >
              <span className="truncate">{t.label}</span>
              {currentFolderId === t.id && <span>✓</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
