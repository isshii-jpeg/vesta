// 広告挿入ページの「配信プレビュー」用データの組み立て。
// 端末に配るのと同じ resolvePlayerPlaylist を通すので、時間帯スロット・キャンペーン期間・
// 除外設定・頻度ルールがそのまま反映される。違いは 1 点だけ: 全体スイッチが OFF でも
// ON だったものとして合成する (ON にする前に仕上がりを確認できるように)。

import { prisma } from '@/lib/prisma';
import { resolvePlayerPlaylist, type InsertionSummary } from '@/lib/player-config';
import { isWithinSchedule, parseSchedule } from '@/lib/schedule';
import { LEVEL_LABEL, WBGT_SOURCE_META, parseWbgtConfig, resolveScale } from '@/lib/wbgt';
import { resolveWbgt } from '@/lib/wbgt-resolve';
import { getTokyoWbgtSource, sourceForPrefecture } from '@/lib/wbgt-source';
import type { PreviewItem, PreviewWbgt } from './preview';

export type InsertionPreviewData = {
  playerName: string;
  at: Date;
  playlistName: string | null;
  fromSlot: boolean;
  items: PreviewItem[];
  insertion: InsertionSummary | null;
  droppedCount: number;
  wbgt: PreviewWbgt | null;
  // WBGT は ON だが現在値が取れておらず、仮の値でバッジを出している
  wbgtPlaceholder: boolean;
  // この時刻は営業時間外 (実機は消灯)
  sleeping: boolean;
  dynamicMode: boolean;
};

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

  const resolved = await resolvePlayerPlaylist(player, at, { assumeInsertionEnabled: true });
  const titles = resolved
    ? await prisma.ad.findMany({
        where: { id: { in: Array.from(new Set(resolved.items.map((i) => i.adId))) } },
        select: { id: true, title: true },
      })
    : [];
  const titleById = new Map(titles.map((t) => [t.id, t.title]));

  // WBGT: 値は常に「今」のもの (過去・未来の時刻を選んでも予報は持っていない)
  const cfg = parseWbgtConfig(player.wbgtConfigJson);
  let wbgt: PreviewWbgt | null = null;
  let wbgtPlaceholder = false;
  if (cfg.enabled && cfg.prefecture) {
    const tokyoSource = await getTokyoWbgtSource();
    const live = await resolveWbgt(cfg, tokyoSource);
    wbgtPlaceholder = live === null;
    wbgt = {
      prefecture: cfg.prefecture,
      spotName: live?.spotName ?? null,
      wbgtC: live?.wbgtC ?? 28.5,
      level: (live?.level ?? 4) as 1 | 2 | 3 | 4 | 5,
      levelLabel: live?.levelLabel ?? LEVEL_LABEL[4],
      creditText:
        live?.creditText ?? WBGT_SOURCE_META[sourceForPrefecture(cfg.prefecture, tokyoSource)].credit,
      showSpotName: cfg.showSpotName,
      showLevelLabel: cfg.showLevelLabel,
      showCredit: cfg.showCredit,
      position: cfg.position,
      scale: resolveScale(cfg),
      mode: cfg.mode,
      betweenAdsSec: cfg.betweenAdsSec,
      intervalMinutes: cfg.intervalMinutes,
      intervalShowSec: cfg.intervalShowSec,
      alertThreshold: cfg.alertThreshold,
    };
  }

  return {
    playerName: player.name,
    at,
    playlistName: resolved?.playlistName ?? null,
    fromSlot: resolved?.fromSlot ?? false,
    items: (resolved?.items ?? []).map((i) => ({
      adId: i.adId,
      title: titleById.get(i.adId) ?? '(無題)',
      mediaType: i.mediaType,
      mediaUrl: i.mediaUrl,
      durationSec: i.durationSec,
      inserted: i.inserted,
    })),
    insertion: resolved?.insertion ?? null,
    droppedCount: resolved?.dropped.length ?? 0,
    wbgt,
    wbgtPlaceholder,
    sleeping: !isWithinSchedule(parseSchedule(player.activeScheduleJson), at),
    dynamicMode: player.mode === 'DYNAMIC',
  };
}
