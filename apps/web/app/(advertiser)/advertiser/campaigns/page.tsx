import Link from 'next/link';
import { requireAdvertiser } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { describeSchedule, parseSchedule } from '@/lib/schedule';
import { formatYen } from '@/lib/stats';

const STATUS_LABEL: Record<string, string> = {
  DRAFT: '下書き',
  ACTIVE: '配信中',
  PAUSED: '一時停止',
  ENDED: '終了',
};
const STATUS_COLOR: Record<string, string> = {
  DRAFT: 'bg-neutral-100 text-neutral-700',
  ACTIVE: 'bg-emerald-100 text-emerald-700',
  PAUSED: 'bg-amber-100 text-amber-800',
  ENDED: 'bg-neutral-100 text-neutral-500',
};

export default async function CampaignsListPage() {
  const user = await requireAdvertiser();
  const campaigns = await prisma.campaign.findMany({
    where: { orgId: user.orgId },
    include: { _count: { select: { ads: true } } },
    orderBy: { createdAt: 'desc' },
  });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">キャンペーン</h1>
        <Link
          href="/advertiser/campaigns/new"
          className="rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
        >
          + 新規作成
        </Link>
      </div>

      {campaigns.length === 0 ? (
        <p className="rounded-lg border border-dashed border-neutral-300 bg-white p-10 text-center text-neutral-500">
          キャンペーンがありません。
        </p>
      ) : (
        <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-neutral-50 text-left text-neutral-600">
              <tr>
                <th className="px-4 py-3 font-medium">名前</th>
                <th className="px-4 py-3 font-medium">状態</th>
                <th className="px-4 py-3 font-medium">期間</th>
                <th className="px-4 py-3 font-medium">スケジュール</th>
                <th className="px-4 py-3 font-medium text-right">日次/累計予算</th>
                <th className="px-4 py-3 font-medium">広告</th>
                <th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {campaigns.map((c) => (
                <tr key={c.id}>
                  <td className="px-4 py-3 font-medium">{c.name}</td>
                  <td className="px-4 py-3">
                    <span className={`rounded px-2 py-0.5 text-xs ${STATUS_COLOR[c.status]}`}>
                      {STATUS_LABEL[c.status]}
                    </span>
                    {c.status === 'PAUSED' && c.pausedReason && (
                      <div className="mt-0.5 text-xs text-neutral-500">{c.pausedReason}</div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-neutral-500">
                    {c.startDate.toLocaleDateString('ja-JP')} 〜{' '}
                    {c.endDate.toLocaleDateString('ja-JP')}
                  </td>
                  <td className="px-4 py-3 text-neutral-500">
                    {describeSchedule(parseSchedule(c.scheduleJson))}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div>{c.dailyBudgetJpy ? formatYen(c.dailyBudgetJpy) : '—'}</div>
                    <div className="text-xs text-neutral-500">
                      {c.totalBudgetJpy ? formatYen(c.totalBudgetJpy) : '—'}
                    </div>
                  </td>
                  <td className="px-4 py-3">{c._count.ads}</td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      href={`/advertiser/campaigns/${c.id}`}
                      className="text-brand-700 hover:underline"
                    >
                      編集
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
