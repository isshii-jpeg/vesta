import Link from 'next/link';
import { requireAdvertiser } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { STATUS_LABEL, STATUS_COLOR } from '@/lib/ads';

export default async function AdvertiserAdsPage() {
  const user = await requireAdvertiser();
  const ads = await prisma.ad.findMany({
    where: { orgId: user.orgId },
    orderBy: { createdAt: 'desc' },
  });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">広告</h1>
        <Link
          href="/advertiser/ads/new"
          className="rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
        >
          + 入稿
        </Link>
      </div>

      {ads.length === 0 ? (
        <p className="rounded-lg border border-dashed border-neutral-300 bg-white p-10 text-center text-neutral-500">
          まだ広告がありません。「入稿」から素材をアップロードしてください。
        </p>
      ) : (
        <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-neutral-50 text-left text-neutral-600">
              <tr>
                <th className="px-4 py-3 font-medium">タイトル</th>
                <th className="px-4 py-3 font-medium">タイプ</th>
                <th className="px-4 py-3 font-medium">尺</th>
                <th className="px-4 py-3 font-medium">状態</th>
                <th className="px-4 py-3 font-medium">入稿日</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {ads.map((ad) => (
                <tr key={ad.id}>
                  <td className="px-4 py-3 font-medium">{ad.title}</td>
                  <td className="px-4 py-3">{ad.mediaType}</td>
                  <td className="px-4 py-3">{ad.durationSec}秒</td>
                  <td className="px-4 py-3">
                    <span className={`rounded px-2 py-0.5 text-xs ${STATUS_COLOR[ad.status]}`}>
                      {STATUS_LABEL[ad.status]}
                    </span>
                    {ad.status === 'REJECTED' && ad.rejectionReason && (
                      <p className="mt-1 text-xs text-brand-700">{ad.rejectionReason}</p>
                    )}
                  </td>
                  <td className="px-4 py-3 text-neutral-500">
                    {ad.createdAt.toLocaleDateString('ja-JP')}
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
