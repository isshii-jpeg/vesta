import { notFound } from 'next/navigation';
import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { createAdminClient } from '@/lib/supabase/admin';
import { deletePlaylist } from '../actions';
import { PlaylistEditor, type EditorItem, type AvailableAsset } from './editor';

const SIGNED_URL_TTL_SEC = 60 * 30; // 30 min: 編集中に切れにくいよう長めに

export default async function PlaylistDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const playlist = await prisma.playlist.findUnique({
    where: { id },
    include: {
      items: {
        include: { ad: { include: { org: true } } },
        orderBy: { orderIndex: 'asc' },
      },
    },
  });
  if (!playlist) notFound();

  const opsOrg = await prisma.organization.findFirst({ where: { type: 'ADMIN' } });
  const opsOrgId = opsOrg?.id ?? null;

  const supabase = createAdminClient();
  const sign = async (path: string): Promise<string | null> => {
    const { data, error } = await supabase.storage
      .from('ads')
      .createSignedUrl(path, SIGNED_URL_TTL_SEC);
    return error ? null : data.signedUrl;
  };

  const initialItems: EditorItem[] = await Promise.all(
    playlist.items.map(async (it) => ({
      id: it.id,
      adId: it.adId,
      title: it.ad.title,
      orgName: it.ad.org.name,
      isHouse: opsOrgId !== null && it.ad.orgId === opsOrgId,
      mediaType: it.ad.mediaType,
      mediaUrl: await sign(it.ad.mediaUrl),
      baseDurationSec: it.ad.durationSec,
      durationOverride: it.durationOverride,
      transition: it.transition,
    })),
  );

  // 追加可能なアセット = APPROVED な全 Ad (重複は editor 側で除外)
  const availableAds = await prisma.ad.findMany({
    where: { status: 'APPROVED' },
    include: { org: true },
    orderBy: [{ createdAt: 'desc' }],
  });
  const availableAssets: AvailableAsset[] = await Promise.all(
    availableAds.map(async (a) => ({
      id: a.id,
      title: a.title,
      orgName: a.org.name,
      isHouse: opsOrgId !== null && a.orgId === opsOrgId,
      mediaType: a.mediaType,
      durationSec: a.durationSec,
      signedUrl: await sign(a.mediaUrl),
    })),
  );

  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin/playlists" className="text-sm text-neutral-600 hover:underline">
          ← プレイリスト一覧
        </Link>
        <h1 className="mt-2 text-2xl font-bold">{playlist.name}</h1>
      </div>

      <PlaylistEditor
        playlistId={playlist.id}
        initialItems={initialItems}
        availableAssets={availableAssets}
      />

      <section className="rounded-lg border border-brand-200 bg-brand-50 p-5">
        <h2 className="text-base font-semibold text-brand-900">プレイリストを削除</h2>
        <p className="mt-1 text-sm text-brand-800">
          割り当てている端末からは未割当に戻ります。
        </p>
        <form action={deletePlaylist.bind(null, playlist.id)} className="mt-3">
          <button
            type="submit"
            className="rounded-md bg-brand-700 px-3 py-2 text-sm font-medium text-white hover:bg-brand-800"
          >
            削除する
          </button>
        </form>
      </section>
    </div>
  );
}
