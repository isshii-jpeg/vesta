// /advertiser/stats.csv — 日別集計 CSV ダウンロード
// ログインしている広告主の orgId に絞り込む。middleware でセッションは確保される。
import { NextResponse } from 'next/server';
import { requireAdvertiser } from '@/lib/auth';
import { getAdvertiserStats } from '@/lib/stats';

export const dynamic = 'force-dynamic';

export async function GET() {
  const user = await requireAdvertiser();
  const stats = await getAdvertiserStats(user.orgId);

  const rows = [
    ['date_jst', 'plays', 'seconds', 'subtotal_jpy', 'tax_jpy', 'total_jpy'],
    ...stats.daily.map((d) => [
      d.date,
      d.plays,
      d.seconds,
      d.subtotalJpy,
      d.taxJpy,
      d.totalJpy,
    ]),
  ];
  const csv = rows.map((r) => r.join(',')).join('\n');

  const today = new Date().toISOString().slice(0, 10);
  return new NextResponse(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="matchup-stats-${today}.csv"`,
      'Cache-Control': 'no-store',
    },
  });
}
