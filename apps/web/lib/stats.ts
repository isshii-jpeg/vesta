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
