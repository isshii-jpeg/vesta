// 素材の「はめ方」(lib/display.ts の Framing) と向きの保存。
// 素材ごとの設定 (Ad.framingJson) と、プレイリストの行だけの上書き (PlaylistItem.framingOverrideJson)。
// 保存したら、その素材を流しうる端末に config 再取得を積む (次の heartbeat で反映)。

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { FacilityRestrictedError, isUserRestricted, restrictedFor } from '../facility-restriction';
import { prisma } from '../prisma';
import type { AuthedUser } from '../auth';
import { ensureCanManageAd, ensureCanManagePlaylist } from '../admin-scope';
import { enqueueConfigRefreshForPlayers, playerIdsUsingAd, enqueueConfigRefreshForPlaylist } from '../player-refresh';
import { audit } from '../audit';
import { FITS, TARGET_ORIENTATIONS, isEmptyFraming, parseFraming, type Framing } from '../display';

const SaveAdFramingSchema = z.object({
  framing: z.unknown(),
  targetOrientation: z.enum(TARGET_ORIENTATIONS),
});

// 受け取った framing を検証し、読めない値や空の値を落とした形にする。
// parseFraming は壊れた入力を {} にしてしまうので、入力があるのに {} になったらエラーにする。
function cleanFraming(raw: unknown): Framing {
  const f = parseFraming(raw);
  const hadInput = raw && typeof raw === 'object' && Object.keys(raw as object).length > 0;
  if (hadInput && isEmptyFraming(f)) throw new Error('はめ方の値を読み取れませんでした');
  return f;
}

export async function saveAdFramingCore(
  user: AuthedUser,
  adId: string,
  input: { framing: unknown; targetOrientation: string },
): Promise<void> {
  await ensureCanManageAd(user, adId);
  // 制限モードの施設では、はめ方は自動 (MatchUp が決める)
  if (await isUserRestricted(user)) throw new FacilityRestrictedError();
  const parsed = SaveAdFramingSchema.parse(input);
  const framing = cleanFraming(parsed.framing);
  await prisma.ad.update({
    where: { id: adId },
    data: { framingJson: framing, targetOrientation: parsed.targetOrientation },
  });
  await audit({
    user,
    action: 'AD_FRAMING_CHANGED',
    targetKind: 'ad',
    targetId: adId,
    meta: { field: 'framing', framing, targetOrientation: parsed.targetOrientation },
  });
  await enqueueConfigRefreshForPlayers(await playerIdsUsingAd(adId), user);
  revalidatePath(`/admin/assets/${adId}/framing`);
  revalidatePath('/admin/assets');
}

// プレイリストの 1 行だけのはめ方。framing が空 ({}) なら上書きを外す (素材の設定に戻る)。
export async function savePlaylistItemFramingCore(
  user: AuthedUser,
  itemId: string,
  framingRaw: unknown,
): Promise<void> {
  const item = await prisma.playlistItem.findUnique({
    where: { id: itemId },
    select: { playlistId: true },
  });
  if (!item) throw new Error('プレイリストの行が見つかりません');
  await ensureCanManagePlaylist(user, item.playlistId);
  if (await restrictedFor(user, item.playlistId)) throw new FacilityRestrictedError();
  const framing = cleanFraming(framingRaw);
  await prisma.playlistItem.update({ where: { id: itemId }, data: { framingOverrideJson: framing } });
  await audit({
    user,
    action: 'PLAYLIST_ITEM_CHANGED',
    targetKind: 'playlist',
    targetId: item.playlistId,
    meta: { op: 'framing', itemId, framing },
  });
  await enqueueConfigRefreshForPlaylist(item.playlistId, user);
  revalidatePath(`/admin/playlists/${item.playlistId}`);
}

// プレイリスト編集画面の「はめ方」ドロップダウン用: 行の上書きの fit だけを変える (null で外す)。
// 他の上書き (切り取りなど) はそのまま残す。
export async function setPlaylistItemFitCore(
  user: AuthedUser,
  playlistId: string,
  itemId: string,
  fit: string | null,
): Promise<void> {
  const item = await prisma.playlistItem.findUnique({
    where: { id: itemId },
    select: { playlistId: true, framingOverrideJson: true },
  });
  if (!item || item.playlistId !== playlistId) throw new Error('プレイリストの行が見つかりません');
  // 制限モードの施設では、はめ方は自動 (MatchUp が決める)
  if (await restrictedFor(user, playlistId)) throw new FacilityRestrictedError();
  const current = parseFraming(item.framingOverrideJson);
  const { fit: _old, ...rest } = current;
  void _old;
  const next = fit ? { ...rest, fit: z.enum(FITS).parse(fit) } : rest;
  await savePlaylistItemFramingCore(user, itemId, next);
}
