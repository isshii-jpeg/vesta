// 広告主ダッシュボード用 統計集計
//
// PlayLog + Ad (orgId フィルタ) + Player (tier) + PricingRule (tier価格) を
// JS 側で集計する (Phase 1 のボリュームなら問題なし。volume が増えたら
// SQL 側で集計 or daily_aggregates のマテビューに切替)。
//
// 内税方式: total = subtotal(税抜) + tax(10%)
import { prisma } from './prisma';
import type { PlayerTier } from '@prisma/client';

const TAX_RATE = 0.1;

export type DailyStat = {
  date: string; // YYYY-MM-DD (JST)
  plays: number;
  seconds: number;
  subtotalJpy: number;
  taxJpy: number;
  totalJpy: number;
};

export type StatsSummary = {
  daily: DailyStat[];
  totals: {
    plays: number;
    seconds: number;
    subtotalJpy: number;
    taxJpy: number;
    totalJpy: number;
  };
};

function toJstDateKey(d: Date): string {
  // JST (UTC+9) でその日の YYYY-MM-DD を取る
  const jst = new Date(d.getTime() + 9 * 60 * 60 * 1000);
  return jst.toISOString().slice(0, 10);
}

// JST で時間単位の bucket key (ISO 上の hour 部分)
function toUtcHourKey(d: Date): string {
  const t = new Date(d);
  t.setUTCMinutes(0, 0, 0);
  return t.toISOString();
}

export async function getAdvertiserStats(
  orgId: string,
  opts: { since: Date; until: Date } = {
    since: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000),
    until: new Date(),
  },
): Promise<StatsSummary> {
  const [logs, pricingRules] = await Promise.all([
    prisma.playLog.findMany({
      where: {
        playedAt: { gte: opts.since, lte: opts.until },
        ad: { orgId },
      },
      include: { player: { select: { tier: true } } },
    }),
    prisma.pricingRule.findMany({
      where: { tier: { not: null }, validTo: null, playerId: null },
      select: { tier: true, pricePerSecJpy: true },
    }),
  ]);

  const tierPrice = new Map<PlayerTier, number>();
  for (const r of pricingRules) {
    if (r.tier) tierPrice.set(r.tier, r.pricePerSecJpy);
  }

  const byDate = new Map<string, { plays: number; seconds: number; subtotalJpy: number }>();
  let grandPlays = 0;
  let grandSeconds = 0;
  let grandSubtotal = 0;

  for (const log of logs) {
    const key = toJstDateKey(log.playedAt);
    const bucket =
      byDate.get(key) ?? { plays: 0, seconds: 0, subtotalJpy: 0 };
    bucket.plays += 1;
    bucket.seconds += log.durationSec;
    const price = tierPrice.get(log.player.tier) ?? 0;
    bucket.subtotalJpy += price * log.durationSec;
    byDate.set(key, bucket);
    grandPlays += 1;
    grandSeconds += log.durationSec;
    grandSubtotal += price * log.durationSec;
  }

  const daily: DailyStat[] = Array.from(byDate.entries())
    .map(([date, s]) => {
      const taxJpy = Math.round(s.subtotalJpy * TAX_RATE);
      return {
        date,
        plays: s.plays,
        seconds: s.seconds,
        subtotalJpy: s.subtotalJpy,
        taxJpy,
        totalJpy: s.subtotalJpy + taxJpy,
      };
    })
    .sort((a, b) => b.date.localeCompare(a.date));

  const grandTax = Math.round(grandSubtotal * TAX_RATE);

  return {
    daily,
    totals: {
      plays: grandPlays,
      seconds: grandSeconds,
      subtotalJpy: grandSubtotal,
      taxJpy: grandTax,
      totalJpy: grandSubtotal + grandTax,
    },
  };
}

export function formatYen(n: number): string {
  return `¥${n.toLocaleString('ja-JP')}`;
}

// ─────────────────────────────────────────────────────────────
// Audience 集計 (Phase 4)
// ─────────────────────────────────────────────────────────────
//
// k-匿名性: バケット観測総数が K_ANONYMITY 未満なら "* 少数のため非表示" として
// 個別カウントは返さない (合計はOK)。法令以前にプロダクトとして個人特定リスクを下げる。
const K_ANONYMITY = 5;

import type { AgeBucket, Gender } from '@prisma/client';

export type AudienceBuckets = {
  byAge: Array<{ bucket: AgeBucket | 'UNKNOWN'; count: number; suppressed: boolean }>;
  byGender: Array<{ gender: Gender | 'UNKNOWN'; count: number; suppressed: boolean }>;
  totalObservations: number; // attentionSeconds の合計ではなく event count
  totalAttentionSec: number;
  windowHours: number;
};

export async function getAudienceForOrg(
  orgId: string,
  hours = 24,
): Promise<AudienceBuckets> {
  const since = new Date(Date.now() - hours * 60 * 60 * 1000);

  // この org の広告が再生された時の AudienceEvent を引く
  // impressionId で紐付け: PlayLog.impressionId === AudienceEvent.impressionId かつ Ad.orgId === orgId
  const events = await prisma.$queryRaw<
    Array<{
      estimatedAgeBucket: AgeBucket | null;
      estimatedGender: Gender | null;
      attentionSeconds: number;
    }>
  >`
    SELECT ae."estimatedAgeBucket", ae."estimatedGender", ae."attentionSeconds"
    FROM "AudienceEvent" ae
    JOIN "PlayLog" pl ON pl."impressionId" = ae."impressionId"
    JOIN "Ad" a ON a.id = pl."adId"
    WHERE a."orgId" = ${orgId}
      AND ae."observedAt" >= ${since}
  `;

  const ageMap = new Map<string, number>();
  const genderMap = new Map<string, number>();
  let totalAttention = 0;
  for (const e of events) {
    const age = e.estimatedAgeBucket ?? 'UNKNOWN';
    const g = e.estimatedGender ?? 'UNKNOWN';
    ageMap.set(age, (ageMap.get(age) ?? 0) + 1);
    genderMap.set(g, (genderMap.get(g) ?? 0) + 1);
    totalAttention += e.attentionSeconds;
  }

  const byAge = Array.from(ageMap.entries()).map(([bucket, count]) => ({
    bucket: bucket as AgeBucket | 'UNKNOWN',
    count,
    suppressed: count < K_ANONYMITY,
  }));
  const byGender = Array.from(genderMap.entries()).map(([gender, count]) => ({
    gender: gender as Gender | 'UNKNOWN',
    count,
    suppressed: count < K_ANONYMITY,
  }));

  return {
    byAge,
    byGender,
    totalObservations: events.length,
    totalAttentionSec: totalAttention,
    windowHours: hours,
  };
}

// ─────────────────────────────────────────────────────────────
// Campaign 別 / 広告別 集計
// ─────────────────────────────────────────────────────────────

export type CampaignStat = {
  campaignId: string | null; // null = 独立広告 (Campaign 未所属)
  campaignName: string;
  plays: number;
  seconds: number;
  subtotalJpy: number;
  taxJpy: number;
  totalJpy: number;
  spentToday: number; // 今日の subtotal (税抜)
};

export async function getCampaignBreakdown(
  orgId: string,
  opts: { since: Date; until: Date } = {
    since: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000),
    until: new Date(),
  },
): Promise<CampaignStat[]> {
  const [logs, pricingRules] = await Promise.all([
    prisma.playLog.findMany({
      where: { playedAt: { gte: opts.since, lte: opts.until }, ad: { orgId } },
      include: {
        player: { select: { tier: true } },
        ad: { include: { campaign: { select: { id: true, name: true } } } },
      },
    }),
    prisma.pricingRule.findMany({
      where: { tier: { not: null }, validTo: null, playerId: null },
      select: { tier: true, pricePerSecJpy: true },
    }),
  ]);
  const tierPrice = new Map<PlayerTier, number>();
  for (const r of pricingRules) if (r.tier) tierPrice.set(r.tier, r.pricePerSecJpy);

  const todayStart = new Date();
  todayStart.setUTCHours(-9, 0, 0, 0); // JST 0時相当

  const map = new Map<string, CampaignStat & { _camId: string | null }>();
  const keyFor = (camId: string | null) => camId ?? 'none';

  for (const log of logs) {
    const cam = log.ad.campaign;
    const k = keyFor(cam?.id ?? null);
    const bucket =
      map.get(k) ?? {
        campaignId: cam?.id ?? null,
        campaignName: cam?.name ?? '(Campaign 未所属)',
        plays: 0,
        seconds: 0,
        subtotalJpy: 0,
        taxJpy: 0,
        totalJpy: 0,
        spentToday: 0,
        _camId: cam?.id ?? null,
      };
    bucket.plays += 1;
    bucket.seconds += log.durationSec;
    const price = tierPrice.get(log.player.tier) ?? 0;
    const cost = price * log.durationSec;
    bucket.subtotalJpy += cost;
    if (log.playedAt >= todayStart) bucket.spentToday += cost;
    map.set(k, bucket);
  }

  return Array.from(map.values())
    .map((b) => {
      const taxJpy = Math.round(b.subtotalJpy * TAX_RATE);
      return {
        campaignId: b.campaignId,
        campaignName: b.campaignName,
        plays: b.plays,
        seconds: b.seconds,
        subtotalJpy: b.subtotalJpy,
        taxJpy,
        totalJpy: b.subtotalJpy + taxJpy,
        spentToday: b.spentToday,
      };
    })
    .sort((a, b) => b.totalJpy - a.totalJpy);
}

export async function getCampaignSpend(
  campaignId: string,
): Promise<{ today: number; lifetime: number }> {
  // 今日 (JST) の0時を UTC に
  const todayJstMidnight = new Date();
  todayJstMidnight.setUTCHours(-9, 0, 0, 0);

  const [logs, pricingRules] = await Promise.all([
    prisma.playLog.findMany({
      where: { campaignId },
      include: { player: { select: { tier: true } } },
    }),
    prisma.pricingRule.findMany({
      where: { tier: { not: null }, validTo: null, playerId: null },
      select: { tier: true, pricePerSecJpy: true },
    }),
  ]);
  const tierPrice = new Map<PlayerTier, number>();
  for (const r of pricingRules) if (r.tier) tierPrice.set(r.tier, r.pricePerSecJpy);

  let today = 0;
  let lifetime = 0;
  for (const log of logs) {
    const price = tierPrice.get(log.player.tier) ?? 0;
    const cost = price * log.durationSec;
    lifetime += cost;
    if (log.playedAt >= todayJstMidnight) today += cost;
  }
  return { today, lifetime };
}

// チャート用: 過去 N 日を 0 埋めで返す (日付の歯抜けが無いように)
export type DailyChartPoint = {
  date: string; // YYYY-MM-DD (JST)
  plays: number;
  totalJpy: number;
};

export function fillDailyChart(daily: DailyStat[], days = 30): DailyChartPoint[] {
  const map = new Map(daily.map((d) => [d.date, d]));
  const today = new Date();
  const result: DailyChartPoint[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today.getTime() - i * 24 * 60 * 60 * 1000);
    const key = toJstDateKey(d);
    const found = map.get(key);
    result.push({
      date: key.slice(5), // MM-DD だけ表示
      plays: found?.plays ?? 0,
      totalJpy: found?.totalJpy ?? 0,
    });
  }
  return result;
}

// ─────────────────────────────────────────────────────────────
// 時間別集計 (移動24時間ウィンドウ)
// ─────────────────────────────────────────────────────────────

export type HourlyStat = {
  hourUtc: string; // ISO (UTC, 分秒=0)
  hourLabel: string; // JST 表示用 "HH:00"
  plays: number;
  totalJpy: number;
};

export async function getAdvertiserHourlyStats(
  orgId: string,
  hours = 24,
): Promise<HourlyStat[]> {
  const now = new Date();
  const since = new Date(now.getTime() - hours * 60 * 60 * 1000);

  const [logs, pricingRules] = await Promise.all([
    prisma.playLog.findMany({
      where: { playedAt: { gte: since, lte: now }, ad: { orgId } },
      include: { player: { select: { tier: true } } },
    }),
    prisma.pricingRule.findMany({
      where: { tier: { not: null }, validTo: null, playerId: null },
      select: { tier: true, pricePerSecJpy: true },
    }),
  ]);
  const tierPrice = new Map<PlayerTier, number>();
  for (const r of pricingRules) if (r.tier) tierPrice.set(r.tier, r.pricePerSecJpy);

  // 全 hours 分の bucket を 0 で初期化 (データ無い時間も棒として並べる)
  const buckets = new Map<string, { plays: number; subtotalJpy: number }>();
  for (let i = hours - 1; i >= 0; i--) {
    const t = new Date(now.getTime() - i * 60 * 60 * 1000);
    buckets.set(toUtcHourKey(t), { plays: 0, subtotalJpy: 0 });
  }

  for (const log of logs) {
    const k = toUtcHourKey(log.playedAt);
    const b = buckets.get(k);
    if (!b) continue;
    b.plays += 1;
    const price = tierPrice.get(log.player.tier) ?? 0;
    b.subtotalJpy += price * log.durationSec;
  }

  return Array.from(buckets.entries()).map(([hourUtc, s]) => {
    const d = new Date(hourUtc);
    const jst = new Date(d.getTime() + 9 * 60 * 60 * 1000);
    const hourLabel = `${String(jst.getUTCHours()).padStart(2, '0')}:00`;
    const taxJpy = Math.round(s.subtotalJpy * TAX_RATE);
    return { hourUtc, hourLabel, plays: s.plays, totalJpy: s.subtotalJpy + taxJpy };
  });
}
