// PlaylistEditor に渡すデータ (現在のアイテム + 追加候補アセット) の組み立て。
// プレイリスト詳細ページと端末詳細ページ (店舗管理者向け埋め込み) で共用する。

import { prisma } from '@/lib/prisma';
import { createAdminClient } from '@/lib/supabase/admin';
import type { EditorItem, AvailableAsset } from './[id]/editor';

const SIGNED_URL_TTL_SEC = 60 * 30; // 30 min: 編集中に切れにくいよう長めに

export async function loadPlaylistEditorData(
  playlistId: string,
  // 指定すると追加候補アセットをその createdById のものに絞る (店舗管理者向け)
  opts: { assetsCreatedById?: string } = {},
): Promise<{ initialItems: EditorItem[]; availableAssets: AvailableAsset[] }> {
  const items = await prisma.playlistItem.findMany({
    where: { playlistId },
    include: { ad: { include: { org: true } } },
    orderBy: { orderIndex: 'asc' },
  });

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
    items.map(async (it) => ({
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

  // 追加可能なアセット = APPROVED な Ad (重複は editor 側で除外)
  const availableAds = await prisma.ad.findMany({
    where: {
      status: 'APPROVED',
      ...(opts.assetsCreatedById ? { createdById: opts.assetsCreatedById } : {}),
    },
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

  return { initialItems, availableAssets };
}
