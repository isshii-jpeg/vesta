import Link from 'next/link';
import { requireAdvertiser } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

export default async function AdvertiserDashboardPage() {
  const user = await requireAdvertiser();

  const [adCount, pendingCount, approvedCount] = await Promise.all([
    prisma.ad.count({ where: { orgId: user.orgId } }),
    prisma.ad.count({ where: { orgId: user.orgId, status: 'PENDING' } }),
    prisma.ad.count({ where: { orgId: user.orgId, status: { in: ['APPROVED', 'SCHEDULED', 'LIVE'] } } }),
  ]);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">ダッシュボード</h1>
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-lg border border-neutral-200 bg-white p-5">
          <div className="text-sm text-neutral-600">広告 (合計)</div>
          <div className="mt-1 text-3xl font-bold">{adCount}</div>
        </div>
        <div className="rounded-lg border border-neutral-200 bg-white p-5">
          <div className="text-sm text-neutral-600">審査待ち</div>
          <div className="mt-1 text-3xl font-bold">{pendingCount}</div>
        </div>
        <div className="rounded-lg border border-neutral-200 bg-white p-5">
          <div className="text-sm text-neutral-600">配信中</div>
          <div className="mt-1 text-3xl font-bold">{approvedCount}</div>
        </div>
      </div>
      <Link
        href="/advertiser/ads/new"
        className="inline-block rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
      >
        広告を入稿
      </Link>
    </div>
  );
}
