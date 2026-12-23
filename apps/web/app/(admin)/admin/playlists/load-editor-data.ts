// PlaylistEditor に渡すデータ (現在のアイテム + 追加候補アセット) の組み立て。
// プレイリスト詳細ページと端末詳細ページ (店舗管理者向け埋め込み) で共用する。

import { prisma } from '@/lib/prisma';
import { signMediaUrls } from '@/lib/media-storage';
import { parseFraming } from '@/lib/display';
import { dateToJstYmd } from '@/lib/dayparts';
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
  const signedByPath = await signMediaUrls(paths, SIGNED_URL_TTL_SEC);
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
    widthPx: it.ad.widthPx,
    heightPx: it.ad.heightPx,
    fitOverride: parseFraming(it.framingOverrideJson).fit ?? null,
    adFit: parseFraming(it.ad.framingJson).fit ?? null,
    daypartWeekday: it.daypartWeekday,
    daypartWeekend: it.daypartWeekend,
    startYmd: dateToJstYmd(it.startAt),
    endYmd: dateToJstYmd(it.endAt, true),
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
