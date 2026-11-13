// 端末の稼働履歴 (PlayerUptimeEvent)。
//
// 端末からの通信 (heartbeat / config 取得) が届くたびに markSeen を呼ぶ。前回の通信から
// 3 分 (ONLINE_THRESHOLD_MS) 以上空いていれば、その空白をオフライン区間として 1 件残す。
// heartbeat と config 取得はほぼ同時に届くので、lastSeenAt を「前回値のまま」で条件付き更新し、
// 更新できた側だけが記録する (二重記録しない)。

import { prisma } from './prisma';
import { ONLINE_THRESHOLD_MS } from './player-status';

export async function markSeen(
  player: { id: string; lastSeenAt: Date | null },
  now: Date = new Date(),
): Promise<void> {
  const claimed = await prisma.player.updateMany({
    where: { id: player.id, lastSeenAt: player.lastSeenAt },
    data: { lastSeenAt: now },
  });
  if (claimed.count === 0) return; // 別のリクエストが先に更新した
  if (player.lastSeenAt && now.getTime() - player.lastSeenAt.getTime() > ONLINE_THRESHOLD_MS) {
    await prisma.playerUptimeEvent.create({
      data: { playerId: player.id, type: 'OFFLINE', startedAt: player.lastSeenAt, endedAt: now },
    });
  }
}

export type UptimeSummary = {
  days: number;
  offline: { from: Date; to: Date | null; minutes: number }[];
  appStarts: Date[];
  totalOfflineMinutes: number;
};

// 直近 N 日の履歴。現在オフライン中なら、終わりの無い区間として末尾に足す。
export async function loadUptime(
  player: { id: string; lastSeenAt: Date | null },
  days: number,
  now: Date = new Date(),
): Promise<UptimeSummary> {
  const since = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  const events = await prisma.playerUptimeEvent.findMany({
    where: {
      playerId: player.id,
      OR: [{ startedAt: { gte: since } }, { endedAt: { gte: since } }],
    },
    orderBy: { startedAt: 'asc' },
  });
  const offline = events
    .filter((e) => e.type === 'OFFLINE')
    .map((e) => ({
      from: e.startedAt,
      to: e.endedAt,
      minutes: Math.round(((e.endedAt ?? now).getTime() - e.startedAt.getTime()) / 60000),
    }));
  if (player.lastSeenAt && now.getTime() - player.lastSeenAt.getTime() > ONLINE_THRESHOLD_MS) {
    offline.push({
      from: player.lastSeenAt,
      to: null,
      minutes: Math.round((now.getTime() - player.lastSeenAt.getTime()) / 60000),
    });
  }
  return {
    days,
    offline,
    appStarts: events.filter((e) => e.type === 'APP_START').map((e) => e.startedAt),
    totalOfflineMinutes: offline.reduce((sum, o) => sum + o.minutes, 0),
  };
}
