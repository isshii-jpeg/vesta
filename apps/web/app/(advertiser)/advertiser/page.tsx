import Link from 'next/link';
import { requireAdvertiser } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { getAdvertiserStats, formatYen } from '@/lib/stats';

export const dynamic = 'force-dynamic';

export default async function AdvertiserDashboardPage() {
  const user = await requireAdvertiser();

  const [stats, adCounts] = await Promise.all([
    getAdvertiserStats(user.orgId),
    prisma.ad.groupBy({
      by: ['status'],
      where: { orgId: user.orgId },
      _count: { _all: true },
    }),
  ]);

  const countBy = (s: string) =>
    adCounts.find((g) => g.status === s)?._count._all ?? 0;
  const totalAds = adCounts.reduce((sum, g) => sum + g._count._all, 0);
  const pendingCount = countBy('PENDING');
  const liveCount =
    countBy('APPROVED') + countBy('SCHEDULED') + countBy('LIVE');

  return (
    <div className="space-y-8">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">ダッシュボード</h1>
        <Link
          href="/advertiser/ads/new"
          className="rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
        >
          広告を入稿
        </Link>
      </div>

      {/* ── 過去30日サマリ ── */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-neutral-600">直近30日</h2>
        <div className="grid gap-4 sm:grid-cols-4">
          <StatCard label="再生回数" value={stats.totals.plays.toLocaleString('ja-JP')} />
          <StatCard
            label="再生時間"
            value={`${Math.floor(stats.totals.seconds / 60).toLocaleString('ja-JP')}分`}
            sub={`${stats.totals.seconds.toLocaleString('ja-JP')}秒`}
          />
          <StatCard
            label="費用 (税込)"
            value={formatYen(stats.totals.totalJpy)}
            sub={`内 税 ${formatYen(stats.totals.taxJpy)}`}
          />
          <StatCard
            label="入稿中 / 配信中"
            value={`${pendingCount} / ${liveCount}`}
            sub={`全 ${totalAds} 件`}
          />
        </div>
      </section>

      {/* ── 日別明細 ── */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-neutral-600">日別明細</h2>
          <a
            href="/advertiser/stats.csv"
            className="text-sm text-brand-700 hover:underline"
          >
            CSV ダウンロード
          </a>
        </div>

        {stats.daily.length === 0 ? (
          <p className="rounded-lg border border-dashed border-neutral-300 bg-white p-10 text-center text-sm text-neutral-500">
            まだ再生実績がありません。広告が承認されてプレイリストに組み込まれ、端末で再生されるとここに表示されます。
          </p>
        ) : (
          <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white">
            <table className="w-full text-sm">
              <thead className="bg-neutral-50 text-left text-neutral-600">
                <tr>
                  <th className="px-4 py-3 font-medium">日付 (JST)</th>
                  <th className="px-4 py-3 font-medium text-right">再生回数</th>
                  <th className="px-4 py-3 font-medium text-right">再生秒数</th>
                  <th className="px-4 py-3 font-medium text-right">費用 (税込)</th>
                  <th className="px-4 py-3 font-medium text-right">内 税</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {stats.daily.map((d) => (
                  <tr key={d.date}>
                    <td className="px-4 py-3 font-medium">{d.date}</td>
                    <td className="px-4 py-3 text-right">{d.plays.toLocaleString('ja-JP')}</td>
                    <td className="px-4 py-3 text-right">{d.seconds.toLocaleString('ja-JP')}</td>
                    <td className="px-4 py-3 text-right">{formatYen(d.totalJpy)}</td>
                    <td className="px-4 py-3 text-right text-neutral-500">
                      {formatYen(d.taxJpy)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function StatCard({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-5">
      <div className="text-sm text-neutral-600">{label}</div>
      <div className="mt-1 text-3xl font-bold">{value}</div>
      {sub && <div className="mt-1 text-xs text-neutral-500">{sub}</div>}
    </div>
  );
}
