// 端末ごとの「時間帯別プレイリスト」スロット。
// fromHour <= toHour なら同日内、fromHour > toHour なら overnight (例 22-6)。
// toHour は exclusive (toHour=24 は 0:00 を意味する深夜端境)。

import { z } from 'zod';

export const PlaylistSlotSchema = z.object({
  fromHour: z.number().int().min(0).max(24),
  toHour: z.number().int().min(0).max(24),
  playlistId: z.string().min(1),
});
export type PlaylistSlot = z.infer<typeof PlaylistSlotSchema>;

export const PlaylistSlotsSchema = z.array(PlaylistSlotSchema);

export function parsePlaylistSlots(raw: unknown): PlaylistSlot[] {
  const r = PlaylistSlotsSchema.safeParse(raw ?? []);
  return r.success ? r.data : [];
}

// JST 換算した現在時刻にマッチするスロットを返す (見つからなければ null)。
// 複数マッチした場合は先頭優先 (UI 側で並べ替えできるようにしておく)。
export function currentSlot(
  slots: PlaylistSlot[],
  now: Date = new Date(),
): PlaylistSlot | null {
  const jst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const hour = jst.getUTCHours();
  for (const s of slots) {
    const match =
      s.fromHour <= s.toHour
        ? hour >= s.fromHour && hour < s.toHour
        : hour >= s.fromHour || hour < s.toHour;
    if (match) return s;
  }
  return null;
}

export function describeSlot(s: PlaylistSlot): string {
  return `${String(s.fromHour).padStart(2, '0')}:00-${String(s.toHour).padStart(2, '0')}:00`;
}
