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

  // 追加可能なアセット = APPROVED な Ad (重複は editor 側で除外)
  const [opsOrg, availableAds] = await Promise.all([
    prisma.organization.findFirst({ where: { type: 'ADMIN' } }),
    prisma.ad.findMany({
      where: {
        status: 'APPROVED',
        ...(opts.assetsCreatedById ? { createdById: opts.assetsCreatedById } : {}),
      },
      include: { org: true },
      orderBy: [{ createdAt: 'desc' }],
    }),
  ]);
  const opsOrgId = opsOrg?.id ?? null;

  // 署名 URL は一括発行 (1 リクエスト)。1 件ずつだと素材数ぶん HTTP 往復が発生して遅い。
  const paths = Array.from(
    new Set([...items.map((it) => it.ad.mediaUrl), ...availableAds.map((a) => a.mediaUrl)]),
  );
  const signedByPath = new Map<string, string | null>();
  if (paths.length > 0) {
    const supabase = createAdminClient();
    const { data } = await supabase.storage
      .from('ads')
      .createSignedUrls(paths, SIGNED_URL_TTL_SEC);
    for (const row of data ?? []) {
      signedByPath.set(row.path ?? '', row.error ? null : row.signedUrl);
    }
  }
  const sign = (path: string): string | null => signedByPath.get(path) ?? null;

  const initialItems: EditorItem[] = items.map((it) => ({
    id: it.id,
    adId: it.adId,
    title: it.ad.title,
    orgName: it.ad.org.name,
    isHouse: opsOrgId !== null && it.ad.orgId === opsOrgId,
    mediaType: it.ad.mediaType,
    mediaUrl: sign(it.ad.mediaUrl),
    baseDurationSec: it.ad.durationSec,
    durationOverride: it.durationOverride,
    transition: it.transition,
  }));

  const availableAssets: AvailableAsset[] = availableAds.map((a) => ({
    id: a.id,
    title: a.title,
    orgName: a.org.name,
    isHouse: opsOrgId !== null && a.orgId === opsOrgId,
    mediaType: a.mediaType,
    durationSec: a.durationSec,
    signedUrl: sign(a.mediaUrl),
  }));

  return { initialItems, availableAssets };
}
