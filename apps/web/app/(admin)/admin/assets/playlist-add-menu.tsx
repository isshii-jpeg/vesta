'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { addAssetToPlaylist } from './actions';

export type PlaylistOption = { id: string; name: string };

export function PlaylistAddMenu({
  adId,
  playlists,
  variant = 'button',
}: {
  adId: string;
  playlists: PlaylistOption[];
  variant?: 'button' | 'compact';
}) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const ref = useRef<HTMLDivElement>(null);
  const router = useRouter();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  function add(playlistId: string) {
    const fd = new FormData();
    fd.set('adId', adId);
    fd.set('playlistId', playlistId);
    startTransition(async () => {
      try {
        await addAssetToPlaylist(fd);
        // server action 内で /admin/playlists/<id> へ redirect されるはずだが
        // ネットワーク経路を考慮して念のため refresh も呼ぶ
        router.refresh();
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg.includes('NEXT_REDIRECT')) return;
        alert(msg);
      } finally {
        setOpen(false);
      }
    });
  }

  if (playlists.length === 0) return null;

  return (
    <div ref={ref} className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        disabled={pending}
        className={
          variant === 'compact'
            ? 'rounded bg-brand-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-brand-700 disabled:opacity-50'
            : 'rounded-md bg-brand-600 px-3 py-1 text-xs font-medium text-white hover:bg-brand-700 disabled:opacity-50'
        }
      >
        {pending ? '追加中...' : '+ プレイリスト'}
      </button>
      {open && (
        <div className="absolute right-0 z-20 mt-1 max-h-72 w-56 overflow-y-auto rounded-md border border-neutral-200 bg-white py-1 text-xs shadow-lg">
          {playlists.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => add(p.id)}
              className="block w-full truncate px-3 py-1.5 text-left hover:bg-neutral-50"
            >
              {p.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
