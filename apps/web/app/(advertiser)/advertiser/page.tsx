import Link from 'next/link';
import { requireAdvertiser } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import {
  getAdvertiserStats,
  getAdvertiserHourlyStats,
  getCampaignBreakdown,
  getAudienceForOrg,
  fillDailyChart,
  formatYen,
} from '@/lib/stats';
import { audit } from '@/lib/audit';
import { AutoRefresh } from '@/components/auto-refresh';
import {
  HourlyPlaysChart,
  DailyPlaysAndCostChart,
  AudienceAgeChart,
  AudienceGenderChart,
} from '@/components/charts';

export const dynamic = 'force-dynamic';

export default async function AdvertiserDashboardPage() {
  const user = await requireAdvertiser();

  const [stats, hourly, adCounts, campaignBreakdown, audience] = await Promise.all([
    getAdvertiserStats(user.orgId),
    getAdvertiserHourlyStats(user.orgId, 24),
    prisma.ad.groupBy({
      by: ['status'],
      where: { orgId: user.orgId },
      _count: { _all: true },
    }),
    getCampaignBreakdown(user.orgId),
    getAudienceForOrg(user.orgId, 24),
  ]);

  if (audience.totalObservations > 0) {
    await audit({
      user,
      action: 'AUDIENCE_VIEWED',
      meta: { windowHours: audience.windowHours, observations: audience.totalObservations },
    });
  }

  const dailyChart = fillDailyChart(stats.daily, 30);

  const countBy = (s: string) =>
    adCounts.find((g) => g.status === s)?._count._all ?? 0;
  const totalAds = adCounts.reduce((sum, g) => sum + g._count._all, 0);
  const pendingCount = countBy('PENDING');
  const liveCount =
    countBy('APPROVED') + countBy('SCHEDULED') + countBy('LIVE');

  return (
    <div className="space-y-8">
      <AutoRefresh intervalMs={30_000} />

      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">ダッシュボード</h1>
          <p className="mt-1 text-xs text-neutral-500">30秒ごとに自動更新</p>
        </div>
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

      {/* ── 時間別チャート (直近24h) ── */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-neutral-600">直近24時間 (時間別 再生回数)</h2>
        <div className="rounded-lg border border-neutral-200 bg-white p-4">
          <HourlyPlaysChart data={hourly} />
        </div>
      </section>

      {/* ── 日別チャート (30d) ── */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-neutral-600">直近30日 (日別 再生回数 + 費用)</h2>
        <div className="rounded-lg border border-neutral-200 bg-white p-4">
          <DailyPlaysAndCostChart data={dailyChart} />
          <div className="mt-2 flex gap-4 text-xs text-neutral-500">
            <span>
              <span className="mr-1 inline-block h-2 w-3 rounded-sm bg-brand-600 align-middle" />
              再生回数 (左軸)
            </span>
            <span>
              <span className="mr-1 inline-block h-2 w-3 rounded-sm bg-brand-300 align-middle" />
              費用 税込 (右軸)
            </span>
          </div>
        </div>
      </section>

      {/* ── オーディエンス (直近24h) ── */}
      <section className="space-y-3">
        <div className="flex items-baseline justify-between">
          <h2 className="text-sm font-semibold text-neutral-600">
            オーディエンス (直近24時間)
          </h2>
          <span className="text-xs text-neutral-500">
            観測 {audience.totalObservations.toLocaleString('ja-JP')} 回 / 注視{' '}
            {audience.totalAttentionSec.toLocaleString('ja-JP')} 秒
          </span>
        </div>
        {audience.totalObservations === 0 ? (
          <p className="rounded-lg border border-dashed border-neutral-300 bg-white p-8 text-center text-sm text-neutral-500">
            カメラ搭載端末でこの広告主の広告が再生されると、年齢層と性別の分布がここに表示されます (個人特定不能な集計値のみ)。
          </p>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-lg border border-neutral-200 bg-white p-4">
              <div className="mb-2 text-xs font-medium text-neutral-600">年齢層</div>
              <AudienceAgeChart data={audience.byAge} />
            </div>
            <div className="rounded-lg border border-neutral-200 bg-white p-4">
              <div className="mb-2 text-xs font-medium text-neutral-600">性別</div>
              <AudienceGenderChart data={audience.byGender} />
            </div>
          </div>
        )}
        <p className="text-xs text-neutral-500">
          ※ 個人を特定可能なデータ (画像/特徴量) は端末を出ません。観測数が 5 未満のセグメントは
          薄色 + 「少数のため目安」表記に切り替わります (k-匿名性)。
        </p>
      </section>

      {/* ── キャンペーン別 ── */}
      {campaignBreakdown.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold text-neutral-600">キャンペーン別 (直近30日)</h2>
          <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white">
            <table className="w-full text-sm">
              <thead className="bg-neutral-50 text-left text-neutral-600">
                <tr>
                  <th className="px-4 py-3 font-medium">キャンペーン</th>
                  <th className="px-4 py-3 font-medium text-right">再生回数</th>
                  <th className="px-4 py-3 font-medium text-right">再生秒数</th>
                  <th className="px-4 py-3 font-medium text-right">今日の消化 (税抜)</th>
                  <th className="px-4 py-3 font-medium text-right">合計 (税込)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {campaignBreakdown.map((c) => (
                  <tr key={c.campaignId ?? 'none'}>
                    <td className="px-4 py-3 font-medium">
                      {c.campaignId ? (
                        <Link
                          href={`/advertiser/campaigns/${c.campaignId}`}
                          className="hover:text-brand-700"
                        >
                          {c.campaignName}
                        </Link>
                      ) : (
                        <span className="text-neutral-500">{c.campaignName}</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">{c.plays.toLocaleString('ja-JP')}</td>
                    <td className="px-4 py-3 text-right">{c.seconds.toLocaleString('ja-JP')}</td>
                    <td className="px-4 py-3 text-right text-neutral-500">{formatYen(c.spentToday)}</td>
                    <td className="px-4 py-3 text-right">{formatYen(c.totalJpy)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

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
