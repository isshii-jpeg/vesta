import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { createAdminClient } from '@/lib/supabase/admin';
import { STATUS_LABEL, STATUS_COLOR } from '@/lib/ads';
import { AssetUploadForm } from './upload-form';
import { addAssetToPlaylist, deleteAsset } from './actions';

type Source = 'all' | 'house' | 'advertiser';

async function signedUrl(path: string): Promise<string | null> {
  const supabase = createAdminClient();
  const { data, error } = await supabase.storage.from('ads').createSignedUrl(path, 60 * 10);
  if (error) return null;
  return data.signedUrl;
}

export default async function AssetsPage({
  searchParams,
}: {
  searchParams: Promise<{ source?: string }>;
}) {
  const sp = await searchParams;
  const source: Source = sp.source === 'house' || sp.source === 'advertiser' ? sp.source : 'all';

  const opsOrg = await prisma.organization.findFirst({ where: { type: 'ADMIN' } });
  const opsOrgId = opsOrg?.id ?? null;

  const where = (() => {
    if (source === 'house' && opsOrgId) return { orgId: opsOrgId };
    if (source === 'advertiser' && opsOrgId) return { orgId: { not: opsOrgId } };
    return {};
  })();

  const [ads, playlists] = await Promise.all([
    prisma.ad.findMany({
      where,
      include: { org: true, playlistItems: { select: { playlistId: true } } },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.playlist.findMany({ orderBy: { createdAt: 'desc' } }),
  ]);

  const adsWithUrls = await Promise.all(
    ads.map(async (ad) => ({
      ...ad,
      signedUrl: await signedUrl(ad.mediaUrl),
      isHouse: opsOrgId !== null && ad.orgId === opsOrgId,
      playlistCount: new Set(ad.playlistItems.map((i) => i.playlistId)).size,
    })),
  );

  const counts = {
    all: ads.length,
    house: opsOrgId ? ads.filter((a) => a.orgId === opsOrgId).length : 0,
    advertiser: opsOrgId ? ads.filter((a) => a.orgId !== opsOrgId).length : ads.length,
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">アセット</h1>
          <p className="mt-1 text-sm text-neutral-600">
            広告主入稿の素材と、管理者がアップロードした素材を一覧できます
          </p>
        </div>
      </div>

      <AssetUploadForm playlists={playlists.map((p) => ({ id: p.id, name: p.name }))} />

      <div className="flex gap-2 text-sm">
        <FilterTab href="/admin/assets" current={source} value="all" label={`すべて (${counts.all})`} />
        <FilterTab
          href="/admin/assets?source=house"
          current={source}
          value="house"
          label={`管理者アップロード (${counts.house})`}
        />
        <FilterTab
          href="/admin/assets?source=advertiser"
          current={source}
          value="advertiser"
          label={`広告主入稿 (${counts.advertiser})`}
        />
      </div>

      {adsWithUrls.length === 0 ? (
        <p className="rounded-lg border border-dashed border-neutral-300 bg-white p-10 text-center text-sm text-neutral-500">
          該当するアセットはありません。
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {adsWithUrls.map((ad) => (
            <article
              key={ad.id}
              className="overflow-hidden rounded-lg border border-neutral-200 bg-white"
            >
              <div className="relative aspect-video bg-neutral-100">
                {ad.signedUrl ? (
                  ad.mediaType === 'VIDEO' ? (
                    <video
                      src={ad.signedUrl}
                      controls
                      muted
                      className="h-full w-full bg-black object-contain"
                    />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={ad.signedUrl}
                      alt={ad.title}
                      className="h-full w-full object-contain"
                    />
                  )
                ) : (
                  <div className="flex h-full items-center justify-center text-xs text-neutral-500">
                    プレビュー取得失敗
                  </div>
                )}
                <span
                  className={`absolute left-2 top-2 rounded px-2 py-0.5 text-[10px] font-medium ${
                    ad.isHouse
                      ? 'bg-brand-600 text-white'
                      : 'bg-neutral-700/80 text-white'
                  }`}
                >
                  {ad.isHouse ? '管理者' : '広告主'}
                </span>
              </div>
              <div className="space-y-2 p-4">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-sm font-semibold leading-tight">{ad.title}</h3>
                  <span className={`shrink-0 rounded px-2 py-0.5 text-[10px] ${STATUS_COLOR[ad.status]}`}>
                    {STATUS_LABEL[ad.status]}
                  </span>
                </div>
                <dl className="space-y-0.5 text-xs text-neutral-600">
                  <div>
                    {ad.mediaType} · {ad.durationSec}秒
                  </div>
                  <div>{ad.org.name}</div>
                  <div>
                    使用中 {ad.playlistCount} プレイリスト · {ad.createdAt.toLocaleDateString('ja-JP')}
                  </div>
                </dl>

                {ad.status === 'APPROVED' && playlists.length > 0 && (
                  <form action={addAssetToPlaylist} className="flex gap-1 pt-1">
                    <input type="hidden" name="adId" value={ad.id} />
                    <select
                      name="playlistId"
                      required
                      defaultValue=""
                      className="flex-1 rounded border border-neutral-300 px-2 py-1 text-xs"
                    >
                      <option value="" disabled>
                        プレイリスト選択...
                      </option>
                      {playlists.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="submit"
                      className="rounded bg-brand-600 px-2 py-1 text-xs font-medium text-white hover:bg-brand-700"
                    >
                      追加
                    </button>
                  </form>
                )}

                {ad.isHouse && (
                  <form action={deleteAsset.bind(null, ad.id)} className="pt-1">
                    <button
                      type="submit"
                      className="text-xs text-neutral-500 hover:text-brand-700"
                    >
                      削除
                    </button>
                  </form>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

function FilterTab({
  href,
  current,
  value,
  label,
}: {
  href: string;
  current: Source;
  value: Source;
  label: string;
}) {
  const active = current === value;
  return (
    <Link
      href={href}
      className={
        active
          ? 'rounded-full bg-brand-600 px-3 py-1 text-xs font-medium text-white'
          : 'rounded-full border border-neutral-300 bg-white px-3 py-1 text-xs text-neutral-700 hover:border-neutral-400'
      }
    >
      {label}
    </Link>
  );
}
