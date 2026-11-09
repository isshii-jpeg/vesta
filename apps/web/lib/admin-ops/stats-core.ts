// ダッシュボード・再生統計・監査ログ・WBGT 状況の閲覧用の集計 (管理 API 用)。
//
// グローバル管理者向けダッシュボード (app/(admin)/admin/page.tsx) と WBGT 一覧
// (wbgt/page.tsx, system/wbgt-source/page.tsx) の集計を、API で返せる形にしたもの。
// どれもグローバル管理者 = 全データが対象。

import { Prisma, type AuditAction } from '@prisma/client';
import { prisma } from '../prisma';
import { deriveStatus, formatLastSeen } from '../player-status';
import { parseSchedule, isWithinSchedule } from '../schedule';
import { JWA_TOKYO_PREFECTURE, LEVEL_LABEL, WBGT_SOURCE_META, parseWbgtConfig } from '../wbgt';
import { getTokyoWbgtSourceState } from '../wbgt-source';
import { loadWbgtResolveContext, resolveWbgtFromContext } from '../wbgt-resolve';
import { jwaTokyoIngestStatus } from '../wbgt-ingest';
import { describePlaylistChange } from '../playlist-audit';
import { formatJst } from '../ad-insertion';

const fmt = (d: Date | null | undefined) => (d ? formatJst(d) : null);

// ─── WBGT ────────────────────────────────────────────────────

export async function getWbgtStatus(opts: { includeDisabled?: boolean } = {}) {
  const now = new Date();
  const state = await getTokyoWbgtSourceState();
  const [players, ctx, moeTokyoSpotCount, jwa] = await Promise.all([
    prisma.player.findMany({
      select: { id: true, name: true, location: true, lastSeenAt: true, wbgtConfigJson: true },
      orderBy: { name: 'asc' },
    }),
    loadWbgtResolveContext(state.source, now),
    prisma.wbgtSpot.count({ where: { source: 'MOE', prefectureName: JWA_TOKYO_PREFECTURE } }),
    jwaTokyoIngestStatus(),
  ]);

  const other = state.source === 'MOE' ? 'JWA_TOKYO' : 'MOE';
  const rows = players.map((p) => {
    const cfg = parseWbgtConfig(p.wbgtConfigJson);
    const base = {
      id: p.id,
      name: p.name,
      location: p.location,
      online: deriveStatus(p.lastSeenAt),
      prefecture: cfg.prefecture ?? null,
      enabled: !!(cfg.enabled && cfg.prefecture),
      mode: cfg.mode,
      adminUrl: `/admin/players/${p.id}`,
    };
    if (!base.enabled) return { ...base, source: null, wbgtC: null, level: null, levelLabel: null, measuredAt: null };
    const r = resolveWbgtFromContext(ctx, cfg);
    if (!r) {
      return {
        ...base,
        source: `${cfg.prefecture} (データ未取得)`,
        wbgtC: null,
        level: null,
        levelLabel: null,
        measuredAt: null,
      };
    }
    return {
      ...base,
      source: r.label,
      wbgtC: r.wbgtC,
      level: r.level,
      levelLabel: LEVEL_LABEL[r.level],
      measuredAt: fmt(r.measuredAt),
    };
  });

  const enabled = rows.filter((r) => r.enabled);
  const tokyo = players
    .map((p) => parseWbgtConfig(p.wbgtConfigJson))
    .filter((cfg) => cfg.enabled && cfg.prefecture === JWA_TOKYO_PREFECTURE);

  return {
    nowJst: formatJst(now),
    tokyoSource: {
      source: state.source,
      label: WBGT_SOURCE_META[state.source].label,
      updatedAt: fmt(state.updatedAt),
      updatedBy: state.updatedByEmail,
      otherSource: other,
      tokyoPlayers: tokyo.length,
      // 切り替えると観測点が未選択になり「東京都内最大値」にフォールバックする端末の数
      needSpotPickIfSwitched: tokyo.filter((cfg) =>
        other === 'JWA_TOKYO' ? cfg.spotCodeJwa == null : cfg.spotCode == null,
      ).length,
      moeTokyoSpotCount,
      jwaTokyo: { ...jwa, latestMeasuredAt: fmt(jwa.latestMeasuredAt) },
    },
    summary: {
      total: rows.length,
      enabled: enabled.length,
      warnOrAbove: enabled.filter((r) => r.level !== null && r.level >= 3).length,
      severeOrAbove: enabled.filter((r) => r.level !== null && r.level >= 4).length,
      danger: enabled.filter((r) => r.level === 5).length,
    },
    players: opts.includeDisabled ? rows : enabled,
    ...(opts.includeDisabled
      ? {}
      : { disabledPlayers: rows.filter((r) => !r.enabled).map((r) => ({ id: r.id, name: r.name })) }),
  };
}

// ─── ダッシュボード ──────────────────────────────────────────

export async function getGlobalDashboard(userId: string) {
  const now = new Date();
  const day1 = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const day7 = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

  const players = await prisma.player.findMany({
    select: { id: true, name: true, lastSeenAt: true, activeScheduleJson: true, lastError: true },
  });
  const onlineCount = players.filter((p) => deriveStatus(p.lastSeenAt) === 'ONLINE').length;
  const awakeCount = players.filter((p) => isWithinSchedule(parseSchedule(p.activeScheduleJson))).length;

  const [plays24h, plays7d, pendingAds, advertiserCount, topAds, recentCommands, recentChanges, self, wbgt] =
    await Promise.all([
      prisma.playLog.count({ where: { playedAt: { gte: day1 } } }),
      prisma.playLog.count({ where: { playedAt: { gte: day7 } } }),
      prisma.ad.count({ where: { status: 'PENDING' } }),
      prisma.organization.count({ where: { type: 'ADVERTISER' } }),
      prisma.playLog.groupBy({
        by: ['adId'],
        where: { playedAt: { gte: day1 } },
        _count: { adId: true },
        orderBy: { _count: { adId: 'desc' } },
        take: 5,
      }),
      prisma.playerCommand.findMany({
        include: { player: { select: { id: true, name: true } } },
        orderBy: { issuedAt: 'desc' },
        take: 5,
      }),
      prisma.auditLog.findMany({
        where: { action: 'PLAYLIST_ITEM_CHANGED' },
        orderBy: { occurredAt: 'desc' },
        take: 12,
        select: { id: true, occurredAt: true, userId: true, userEmail: true, metaJson: true },
      }),
      prisma.user.findUnique({ where: { id: userId }, select: { dailyReportEnabled: true } }),
      getWbgtStatus(),
    ]);

  const adRows =
    topAds.length > 0
      ? await prisma.ad.findMany({
          where: { id: { in: topAds.map((t) => t.adId) } },
          select: { id: true, title: true, mediaType: true },
        })
      : [];
  const adMap = new Map(adRows.map((a) => [a.id, a]));

  const changeUserIds = [...new Set(recentChanges.map((c) => c.userId).filter((v): v is string => !!v))];
  const roles = new Map(
    (
      await prisma.user.findMany({ where: { id: { in: changeUserIds } }, select: { id: true, role: true } })
    ).map((u) => [u.id, u.role]),
  );

  return {
    nowJst: formatJst(now),
    players: { total: players.length, online: onlineCount, withinScheduleNow: awakeCount },
    plays: { last24h: plays24h, last7d: plays7d },
    wbgt: {
      warnOrAbove: wbgt.summary.warnOrAbove,
      danger: wbgt.summary.danger,
    },
    pendingAdReviews: pendingAds,
    advertiserOrgs: advertiserCount,
    topAds24h: topAds.map((t) => ({
      adId: t.adId,
      title: adMap.get(t.adId)?.title ?? '(削除済み)',
      mediaType: adMap.get(t.adId)?.mediaType ?? null,
      plays: t._count.adId,
    })),
    errorPlayers: players
      .filter((p) => p.lastError)
      .slice(0, 5)
      .map((p) => ({ id: p.id, name: p.name, error: p.lastError })),
    recentCommands: recentCommands.map((c) => ({
      id: c.id,
      player: c.player,
      type: c.type,
      status: c.status,
      issuedAt: formatJst(c.issuedAt),
      issuedBy: c.issuedByEmail,
    })),
    playlistChanges: recentChanges.map((c) => {
      const meta = (c.metaJson ?? {}) as Record<string, unknown>;
      return {
        at: formatJst(c.occurredAt),
        ago: formatLastSeen(c.occurredAt),
        by: c.userEmail ?? 'システム',
        isStore: c.userId ? roles.get(c.userId) === 'EDITOR' : false,
        summary: describePlaylistChange({
          op: meta.op as string | undefined,
          adTitle: meta.adTitle as string | undefined,
          playlistName: meta.playlistName as string | undefined,
          deviceNames: meta.deviceNames as string[] | undefined,
        }),
      };
    }),
    dailyReportEnabled: self?.dailyReportEnabled ?? false,
  };
}

// ─── 再生統計 ────────────────────────────────────────────────

export async function getPlayStats(opts: {
  since: Date;
  until: Date;
  playerIds?: string[];
  adIds?: string[];
  top: number;
  logLimit: number;
}) {
  const where: Prisma.PlayLogWhereInput = {
    playedAt: { gte: opts.since, lt: opts.until },
    ...(opts.playerIds?.length ? { playerId: { in: opts.playerIds } } : {}),
    ...(opts.adIds?.length ? { adId: { in: opts.adIds } } : {}),
  };
  const conds: Prisma.Sql[] = [
    Prisma.sql`"playedAt" >= ${opts.since}`,
    Prisma.sql`"playedAt" < ${opts.until}`,
  ];
  if (opts.playerIds?.length) conds.push(Prisma.sql`"playerId" IN (${Prisma.join(opts.playerIds)})`);
  if (opts.adIds?.length) conds.push(Prisma.sql`"adId" IN (${Prisma.join(opts.adIds)})`);

  const [totals, byDay, byPlayer, byAd, logs] = await Promise.all([
    prisma.playLog.aggregate({ where, _count: { _all: true }, _sum: { durationSec: true } }),
    prisma.$queryRaw<{ day: string; plays: number; seconds: number }[]>`
      SELECT to_char("playedAt" + interval '9 hours', 'YYYY-MM-DD') AS day,
             count(*)::int AS plays,
             coalesce(sum("durationSec"), 0)::int AS seconds
      FROM "PlayLog"
      WHERE ${Prisma.join(conds, ' AND ')}
      GROUP BY 1
      ORDER BY 1
    `,
    prisma.playLog.groupBy({
      by: ['playerId'],
      where,
      _count: { _all: true },
      _sum: { durationSec: true },
      orderBy: { _count: { playerId: 'desc' } },
      take: opts.top,
    }),
    prisma.playLog.groupBy({
      by: ['adId'],
      where,
      _count: { _all: true },
      _sum: { durationSec: true },
      orderBy: { _count: { adId: 'desc' } },
      take: opts.top,
    }),
    opts.logLimit > 0
      ? prisma.playLog.findMany({
          where,
          orderBy: { playedAt: 'desc' },
          take: opts.logLimit,
          select: {
            playedAt: true,
            durationSec: true,
            completed: true,
            playerId: true,
            adId: true,
          },
        })
      : Promise.resolve([]),
  ]);

  const playerIds = [...new Set([...byPlayer.map((r) => r.playerId), ...logs.map((l) => l.playerId)])];
  const adIds = [...new Set([...byAd.map((r) => r.adId), ...logs.map((l) => l.adId)])];
  const [pRows, aRows] = await Promise.all([
    prisma.player.findMany({ where: { id: { in: playerIds } }, select: { id: true, name: true } }),
    prisma.ad.findMany({ where: { id: { in: adIds } }, select: { id: true, title: true } }),
  ]);
  const pName = new Map(pRows.map((p) => [p.id, p.name]));
  const aTitle = new Map(aRows.map((a) => [a.id, a.title]));

  return {
    range: { since: formatJst(opts.since), until: formatJst(opts.until) },
    totals: { plays: totals._count._all, seconds: totals._sum.durationSec ?? 0 },
    byDayJst: byDay,
    byPlayer: byPlayer.map((r) => ({
      playerId: r.playerId,
      name: pName.get(r.playerId) ?? '(削除済み)',
      plays: r._count._all,
      seconds: r._sum.durationSec ?? 0,
    })),
    byAd: byAd.map((r) => ({
      adId: r.adId,
      title: aTitle.get(r.adId) ?? '(削除済み)',
      plays: r._count._all,
      seconds: r._sum.durationSec ?? 0,
    })),
    ...(opts.logLimit > 0
      ? {
          recentLogs: logs.map((l) => ({
            playedAt: formatJst(l.playedAt),
            player: pName.get(l.playerId) ?? l.playerId,
            ad: aTitle.get(l.adId) ?? l.adId,
            durationSec: l.durationSec,
            completed: l.completed,
          })),
        }
      : {}),
  };
}

// ─── 監査ログ ────────────────────────────────────────────────

export async function listAuditLogs(opts: {
  actions?: AuditAction[];
  targetKind?: string;
  targetId?: string;
  userEmail?: string;
  since?: Date;
  until?: Date;
  limit: number;
}) {
  const rows = await prisma.auditLog.findMany({
    where: {
      ...(opts.actions?.length ? { action: { in: opts.actions } } : {}),
      ...(opts.targetKind ? { targetKind: opts.targetKind } : {}),
      ...(opts.targetId ? { targetId: opts.targetId } : {}),
      ...(opts.userEmail ? { userEmail: opts.userEmail } : {}),
      ...(opts.since || opts.until
        ? {
            occurredAt: {
              ...(opts.since ? { gte: opts.since } : {}),
              ...(opts.until ? { lt: opts.until } : {}),
            },
          }
        : {}),
    },
    orderBy: { occurredAt: 'desc' },
    take: opts.limit,
  });
  return rows.map((r) => ({
    id: r.id,
    occurredAt: formatJst(r.occurredAt),
    action: r.action,
    userEmail: r.userEmail,
    targetKind: r.targetKind,
    targetId: r.targetId,
    meta: r.metaJson,
  }));
}
