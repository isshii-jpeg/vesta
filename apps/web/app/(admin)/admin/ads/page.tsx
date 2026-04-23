import { prisma } from '@/lib/prisma';
import { createAdminClient } from '@/lib/supabase/admin';
import { STATUS_LABEL, STATUS_COLOR } from '@/lib/ads';
import { approveAd, rejectAd } from './actions';

async function signedUrl(path: string): Promise<string | null> {
  const supabase = createAdminClient();
  const { data, error } = await supabase.storage.from('ads').createSignedUrl(path, 60 * 10);
  if (error) return null;
  return data.signedUrl;
}

export default async function AdReviewPage() {
  const ads = await prisma.ad.findMany({
    where: { status: { in: ['PENDING', 'APPROVED', 'REJECTED'] } },
    include: { org: true },
    orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
  });

  const adsWithUrls = await Promise.all(
    ads.map(async (ad) => ({ ...ad, signedUrl: await signedUrl(ad.mediaUrl) })),
  );

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">広告審査</h1>

      {adsWithUrls.length === 0 ? (
        <p className="rounded-lg border border-dashed border-neutral-300 bg-white p-10 text-center text-neutral-500">
          審査対象の広告はありません。
        </p>
      ) : (
        <div className="space-y-4">
          {adsWithUrls.map((ad) => (
            <article
              key={ad.id}
              className="rounded-lg border border-neutral-200 bg-white p-5"
            >
              <div className="flex items-start justify-between gap-6">
                <div className="flex-1 space-y-2">
                  <div className="flex items-center gap-3">
                    <h2 className="text-lg font-semibold">{ad.title}</h2>
                    <span className={`rounded px-2 py-0.5 text-xs ${STATUS_COLOR[ad.status]}`}>
                      {STATUS_LABEL[ad.status]}
                    </span>
                  </div>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                    <dt className="text-neutral-600">広告主</dt>
                    <dd>{ad.org.name}</dd>
                    <dt className="text-neutral-600">タイプ / 尺</dt>
                    <dd>{ad.mediaType} · {ad.durationSec}秒</dd>
                    <dt className="text-neutral-600">入稿日時</dt>
                    <dd>{ad.createdAt.toLocaleString('ja-JP')}</dd>
                  </dl>
                  {ad.rejectionReason && (
                    <p className="rounded bg-brand-50 p-2 text-sm text-brand-800">
                      差戻し理由: {ad.rejectionReason}
                    </p>
                  )}
                </div>
                <div className="w-64 shrink-0">
                  {ad.signedUrl ? (
                    ad.mediaType === 'VIDEO' ? (
                      <video src={ad.signedUrl} controls className="aspect-video w-full rounded bg-black" />
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={ad.signedUrl} alt={ad.title} className="aspect-video w-full rounded object-contain bg-neutral-50" />
                    )
                  ) : (
                    <div className="aspect-video w-full rounded bg-neutral-100 text-center text-xs text-neutral-500 flex items-center justify-center">
                      プレビュー取得失敗
                    </div>
                  )}
                </div>
              </div>

              {ad.status === 'PENDING' && (
                <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-neutral-100 pt-4">
                  <form action={approveAd.bind(null, ad.id)}>
                    <button
                      type="submit"
                      className="rounded-md bg-emerald-600 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-700"
                    >
                      承認
                    </button>
                  </form>
                  <form action={rejectAd} className="flex flex-1 items-end gap-2">
                    <input type="hidden" name="adId" value={ad.id} />
                    <label className="flex-1">
                      <span className="text-xs text-neutral-600">差戻し理由</span>
                      <input
                        name="reason"
                        required
                        placeholder="例: 解像度が要件を満たしていません"
                        className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
                      />
                    </label>
                    <button
                      type="submit"
                      className="rounded-md border border-brand-600 px-3 py-2 text-sm font-medium text-brand-700 hover:bg-brand-50"
                    >
                      差戻し
                    </button>
                  </form>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
