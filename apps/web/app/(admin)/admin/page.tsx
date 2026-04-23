import Link from 'next/link';
import { prisma } from '@/lib/prisma';

export default async function AdminDashboardPage() {
  const [playerCount, pendingAdCount, advertiserCount] = await Promise.all([
    prisma.player.count(),
    prisma.ad.count({ where: { status: 'PENDING' } }),
    prisma.organization.count({ where: { type: 'ADVERTISER' } }),
  ]);

  const cards = [
    { href: '/admin/players', label: '端末', value: playerCount, hint: '登録済み' },
    { href: '/admin/ads', label: '審査待ち', value: pendingAdCount, hint: '広告' },
    { href: '/admin/advertisers', label: '広告主', value: advertiserCount, hint: '組織' },
  ];

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">ダッシュボード</h1>
      <div className="grid gap-4 sm:grid-cols-3">
        {cards.map((c) => (
          <Link
            key={c.href}
            href={c.href}
            className="rounded-lg border border-neutral-200 bg-white p-5 hover:border-brand-600"
          >
            <div className="text-sm text-neutral-600">{c.label}</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-3xl font-bold">{c.value}</span>
              <span className="text-sm text-neutral-500">{c.hint}</span>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
