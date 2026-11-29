// 端末の「流れる予定の映像」を仮想再生するためのデータ組み立て (components/virtual-player.tsx 用)。
// 端末に配るのと同じ resolvePlayerPlaylist を通すので、時間帯スロット・キャンペーン期間・
// 広告挿入の除外と頻度がそのまま反映される。

import type { Player } from '@prisma/client';
import { prisma } from './prisma';
import { resolvePlayerPlaylist, type InsertionSummary } from './player-config';
import { isWithinSchedule, parseSchedule } from './schedule';
import { parseDisplayConfig } from './display';
import { LEVEL_LABEL, WBGT_SOURCE_META, parseWbgtConfig, resolveScale } from './wbgt';
import { resolveWbgt } from './wbgt-resolve';
import { getTokyoWbgtSource, sourceForPrefecture } from './wbgt-source';
import type { PreviewItem, PreviewWbgt } from '@/components/virtual-player';

export type PlayerPreview = {
  playerId: string;
  at: Date;
  playlistName: string | null;
  fromSlot: boolean;
  // 配信内容の指紋 (端末が申告してくる clientFingerprint と突き合わせられる)
  fingerprint: string | null;
  items: PreviewItem[];
  // 1 ループの長さ (秒)。動画は登録されている尺で数える。
  loopSec: number;
  insertion: InsertionSummary | null;
  droppedCount: number;
  wbgt: PreviewWbgt | null;
  // WBGT は ON だが現在値が取れておらず、仮の値でバッジを出している
  wbgtPlaceholder: boolean;
  // この時刻は営業時間外 (実機は消灯)
  sleeping: boolean;
  // 端末の画面比率 (未設定なら 16:9)
  aspect: string;
};

export async function buildPlayerPreviews(
  players: Player[],
  at: Date,
  // assumeInsertionEnabled: 広告挿入の全体スイッチが OFF でも ON だったものとして合成する
  opts: { assumeInsertionEnabled?: boolean } = {},
): Promise<Map<string, PlayerPreview>> {
  const tokyoSource = await getTokyoWbgtSource();
  const resolved = await Promise.all(
    players.map(async (player) => {
      const cfg = parseWbgtConfig(player.wbgtConfigJson);
      const [playlist, liveWbgt] = await Promise.all([
        resolvePlayerPlaylist(player, at, opts),
        // WBGT の値は常に「今」のもの (過去・未来の時刻を選んでも予報は持っていない)
        cfg.enabled && cfg.prefecture ? resolveWbgt(cfg, tokyoSource) : null,
      ]);
      return { player, cfg, playlist, liveWbgt };
    }),
  );

  const adIds = new Set(resolved.flatMap((r) => r.playlist?.items.map((i) => i.adId) ?? []));
  const titles =
    adIds.size > 0
      ? await prisma.ad.findMany({
          where: { id: { in: [...adIds] } },
          select: { id: true, title: true },
        })
      : [];
  const titleById = new Map(titles.map((t) => [t.id, t.title]));

  const out = new Map<string, PlayerPreview>();
  for (const { player, cfg, playlist, liveWbgt } of resolved) {
    let wbgt: PreviewWbgt | null = null;
    if (cfg.enabled && cfg.prefecture) {
      wbgt = {
        prefecture: cfg.prefecture,
        spotName: liveWbgt?.spotName ?? null,
        wbgtC: liveWbgt?.wbgtC ?? 28.5,
        level: (liveWbgt?.level ?? 4) as 1 | 2 | 3 | 4 | 5,
        levelLabel: liveWbgt?.levelLabel ?? LEVEL_LABEL[4],
        creditText:
          liveWbgt?.creditText ??
          WBGT_SOURCE_META[sourceForPrefecture(cfg.prefecture, tokyoSource)].credit,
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
    const items: PreviewItem[] = (playlist?.items ?? []).map((i) => ({
      adId: i.adId,
      title: titleById.get(i.adId) ?? '(無題)',
      mediaType: i.mediaType,
      mediaUrl: i.mediaUrl,
      durationSec: i.durationSec,
      inserted: i.inserted,
      framing: i.framing,
    }));
    out.set(player.id, {
      playerId: player.id,
      at,
      playlistName: playlist?.playlistName ?? null,
      fromSlot: playlist?.fromSlot ?? false,
      fingerprint: playlist?.fingerprint ?? null,
      items,
      loopSec: items.reduce((sum, i) => sum + i.durationSec, 0),
      insertion: playlist?.insertion ?? null,
      droppedCount: playlist?.dropped.length ?? 0,
      wbgt,
      wbgtPlaceholder: wbgt !== null && liveWbgt === null,
      sleeping: !isWithinSchedule(parseSchedule(player.activeScheduleJson), at),
      aspect: parseDisplayConfig(player.displayJson).aspect,
    });
  }
  return out;
}

// プレビューの注記用: WBGT バッジがいつ出るか
export function describeWbgtTiming(w: PreviewWbgt): string {
  switch (w.mode) {
    case 'ALWAYS':
      return '常時表示';
    case 'BETWEEN_ADS':
      return `素材の切替時に ${w.betweenAdsSec} 秒表示`;
    case 'INTERVAL':
      return `${w.intervalMinutes} 分ごとに ${w.intervalShowSec} 秒表示`;
    case 'ALERT_ONLY':
      return `警戒レベル ${w.alertThreshold} 以上のときだけ表示 (現在レベル ${w.level}: ${
        w.level >= w.alertThreshold ? '表示' : '非表示'
      })`;
  }
}
