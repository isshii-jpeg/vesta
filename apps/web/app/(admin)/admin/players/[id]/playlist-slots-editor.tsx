'use client';

import { useState } from 'react';
import { updatePlayerPlaylistSlots } from '../actions';
import type { PlaylistSlot } from '@/lib/playlist-slots';
import { SubmitButton } from '@/components/submit-button';

type Playlist = { id: string; name: string };

export function PlaylistSlotsEditor({
  playerId,
  initialSlots,
  playlists,
}: {
  playerId: string;
  initialSlots: PlaylistSlot[];
  playlists: Playlist[];
}) {
  const [slots, setSlots] = useState<PlaylistSlot[]>(initialSlots);
  const [submitting, setSubmitting] = useState(false);

  const addSlot = () => {
    const defaultPlaylistId = playlists[0]?.id ?? '';
    if (!defaultPlaylistId) return;
    // 空きそうな時間帯を雑に埋める (既存と被ってもユーザーが直す前提)
    const lastSlot = slots[slots.length - 1];
    const nextFrom = lastSlot ? Math.min(lastSlot.toHour, 22) : 9;
    const nextTo = Math.min(nextFrom + 3, 24);
    setSlots([
      ...slots,
      { fromHour: nextFrom, toHour: nextTo, playlistId: defaultPlaylistId },
    ]);
  };

  const removeSlot = (i: number) => {
    setSlots(slots.filter((_, idx) => idx !== i));
  };

  const update = (i: number, patch: Partial<PlaylistSlot>) => {
    setSlots(slots.map((s, idx) => (idx === i ? { ...s, ...patch } : s)));
  };

  const presets: { label: string; from: number; to: number }[] = [
    { label: '朝 6-11', from: 6, to: 11 },
    { label: '昼 11-17', from: 11, to: 17 },
    { label: '夜 17-22', from: 17, to: 22 },
  ];
  const applyPresets = () => {
    const fallbackId = playlists[0]?.id;
    if (!fallbackId) return;
    const defaultPlaylistId = slots[0]?.playlistId ?? fallbackId;
    setSlots(
      presets.map((p) => ({
        fromHour: p.from,
        toHour: p.to,
        playlistId: defaultPlaylistId,
      })),
    );
  };

  // スロットを 1 件でも入れると、その時間帯は「割当 (デフォルト)」が完全に無視される。
  // これを知らずに保存すると、割当をいくら直しても端末が変わらない状態になる。
  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    if (slots.length > 0) {
      const hours = slots
        .map((s) => `${String(s.fromHour).padStart(2, '0')}:00-${String(s.toHour).padStart(2, '0')}:00`)
        .join(', ');
      const ok = window.confirm(
        `時間帯スロットを ${slots.length} 件保存します (${hours})。\n\n` +
          'この時間帯は「割当 (デフォルト)」より優先され、割当のプレイリストは再生されません。\n' +
          '割当を変更しても端末の表示は変わらなくなります。よろしいですか?',
      );
      if (!ok) {
        e.preventDefault();
        return;
      }
    }
    setSubmitting(true);
  };

  return (
    <form
      action={updatePlayerPlaylistSlots.bind(null, playerId)}
      onSubmit={handleSubmit}
      className="space-y-4"
    >
      <input type="hidden" name="slots" value={JSON.stringify(slots)} />

      {slots.length > 0 && (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
          スロットがある時間帯は、下の「割当 (デフォルト)」は<strong>再生されません</strong>。
          終日デフォルトを使いたい場合は、スロットを全て削除して保存してください。
        </p>
      )}

      {slots.length === 0 ? (
        <p className="rounded-md border border-dashed border-neutral-300 bg-neutral-50 p-4 text-sm text-neutral-500">
          時間帯別の割当はありません。下のデフォルトプレイリストが終日再生されます。
        </p>
      ) : (
        <div className="overflow-hidden rounded-md border border-neutral-200">
          <table className="w-full text-sm">
            <thead className="bg-neutral-50 text-left text-neutral-600">
              <tr>
                <th className="px-3 py-2 font-medium">時間帯 (JST)</th>
                <th className="px-3 py-2 font-medium">プレイリスト</th>
                <th className="px-3 py-2"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {slots.map((s, i) => (
                <tr key={i}>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        min={0}
                        max={24}
                        value={s.fromHour}
                        onChange={(e) =>
                          update(i, { fromHour: Number(e.target.value) || 0 })
                        }
                        className="w-14 rounded border border-neutral-300 px-2 py-1 text-right"
                      />
                      <span className="text-neutral-500">:00 〜</span>
                      <input
                        type="number"
                        min={0}
                        max={24}
                        value={s.toHour}
                        onChange={(e) =>
                          update(i, { toHour: Number(e.target.value) || 0 })
                        }
                        className="w-14 rounded border border-neutral-300 px-2 py-1 text-right"
                      />
                      <span className="text-neutral-500">:00</span>
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <select
                      value={s.playlistId}
                      onChange={(e) => update(i, { playlistId: e.target.value })}
                      className="w-full rounded border border-neutral-300 px-2 py-1"
                    >
                      {playlists.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-3 py-2 text-right">
                    <button
                      type="button"
                      onClick={() => removeSlot(i)}
                      className="text-xs text-neutral-500 hover:text-brand-600"
                    >
                      削除
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3 text-sm">
        <button
          type="button"
          onClick={addSlot}
          disabled={playlists.length === 0}
          className="rounded-md border border-neutral-300 px-3 py-1.5 hover:bg-neutral-50 disabled:opacity-40"
        >
          + 時間帯を追加
        </button>
        <button
          type="button"
          onClick={applyPresets}
          disabled={playlists.length === 0}
          className="rounded-md border border-neutral-300 px-3 py-1.5 hover:bg-neutral-50 disabled:opacity-40"
        >
          朝/昼/夜 のプリセットを入れる
        </button>
        <span className="text-xs text-neutral-500">
          ※ 時間は JST、終了時刻 exclusive。複数マッチしたら上が優先。
        </span>
      </div>

      <SubmitButton disabled={submitting} pendingText="保存中…">保存</SubmitButton>
    </form>
  );
}
