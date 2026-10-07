// 広告挿入ページの「配信プレビュー」用データ。組み立ての本体は lib/player-preview.ts。
// ここでの違いは 1 点だけ: 全体スイッチが OFF でも ON だったものとして合成する
// (ON にする前に仕上がりを確認できるように)。

import { prisma } from '@/lib/prisma';
import { buildPlayerPreviews, type PlayerPreview } from '@/lib/player-preview';

export type InsertionPreviewData = PlayerPreview & { playerName: string; dynamicMode: boolean };

// 今日 (日本時間) の指定時刻。hour が無ければ現在時刻。
export function previewTime(hour: number | null, now: Date = new Date()): Date {
  if (hour === null) return now;
  const jst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  return new Date(
    Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth(), jst.getUTCDate(), hour) - 9 * 60 * 60 * 1000,
  );
}

export async function loadInsertionPreview(
  playerId: string,
  at: Date,
): Promise<InsertionPreviewData | null> {
  const player = await prisma.player.findUnique({ where: { id: playerId } });
  if (!player) return null;
  const preview = (await buildPlayerPreviews([player], at, { assumeInsertionEnabled: true })).get(
    player.id,
  )!;
  return { ...preview, playerName: player.name, dynamicMode: player.mode === 'DYNAMIC' };
}
