// POST /api/cron/budget-check
//
// すべての ACTIVE な Campaign について、今日 (JST) と累計の subtotal を集計し
// daily/total の上限を超えていれば PAUSED / ENDED に遷移させる。
//
// 認証: Authorization: Bearer <CRON_SECRET> 必須。
// 呼び出し方:
//   - Vercel Cron (Pro tier): vercel.json に schedule 定義 (まだ Hobby plan なので未設定)
//   - 暫定: GitHub Actions の cron / 外部のスケジューラから手動 POST
//
// 期間 (endDate < 今日) を過ぎている Campaign も ENDED にする。
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import type { PlayerTier } from '@prisma/client';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const auth = request.headers.get('authorization');
  const expected = process.env.CRON_SECRET;
  if (!expected || auth !== `Bearer ${expected}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const now = new Date();
  const todayJstMidnight = new Date();
  todayJstMidnight.setUTCHours(-9, 0, 0, 0);

  const [campaigns, pricingRules] = await Promise.all([
    prisma.campaign.findMany({
      where: { status: { in: ['ACTIVE', 'PAUSED'] } },
    }),
    prisma.pricingRule.findMany({
      where: { tier: { not: null }, validTo: null, playerId: null },
      select: { tier: true, pricePerSecJpy: true },
    }),
  ]);
  const tierPrice = new Map<PlayerTier, number>();
  for (const r of pricingRules) if (r.tier) tierPrice.set(r.tier, r.pricePerSecJpy);

  const actions: Array<{ campaignId: string; action: string; reason: string }> = [];

  for (const c of campaigns) {
    // 期間終了
    if (now > c.endDate && c.status !== 'ENDED') {
      await prisma.campaign.update({
        where: { id: c.id },
        data: { status: 'ENDED', pausedReason: 'PERIOD_END' },
      });
      actions.push({ campaignId: c.id, action: 'ENDED', reason: 'PERIOD_END' });
      continue;
    }

    if (c.status !== 'ACTIVE') continue;

    if (!c.dailyBudgetJpy && !c.totalBudgetJpy) continue;

    // 集計 (今日 + 累計)
    const logs = await prisma.playLog.findMany({
      where: { campaignId: c.id },
      include: { player: { select: { tier: true } } },
    });
    let today = 0;
    let lifetime = 0;
    for (const log of logs) {
      const cost = (tierPrice.get(log.player.tier) ?? 0) * log.durationSec;
      lifetime += cost;
      if (log.playedAt >= todayJstMidnight) today += cost;
    }

    if (c.totalBudgetJpy != null && lifetime >= c.totalBudgetJpy) {
      await prisma.campaign.update({
        where: { id: c.id },
        data: { status: 'ENDED', pausedReason: 'BUDGET_TOTAL' },
      });
      actions.push({ campaignId: c.id, action: 'ENDED', reason: 'BUDGET_TOTAL' });
      continue;
    }
    if (c.dailyBudgetJpy != null && today >= c.dailyBudgetJpy) {
      await prisma.campaign.update({
        where: { id: c.id },
        data: { status: 'PAUSED', pausedReason: 'BUDGET_DAILY' },
      });
      actions.push({ campaignId: c.id, action: 'PAUSED', reason: 'BUDGET_DAILY' });
    }
  }

  return NextResponse.json({ checked: campaigns.length, actions });
}
