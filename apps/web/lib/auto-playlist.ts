// 端末ごとの「配信内容リスト」(deviceLocal プレイリスト) ヘルパ。
//
// モデル: クイック公開は端末ごとに deviceLocal な Playlist を 1 つ持ち、そこに
// Ad を積む。ユーザーには「プレイリスト」としては見せない (一覧・割当プルダウン
// から除外し、端末詳細ページの「この端末の配信内容」としてだけ編集させる)。
// クイック公開 (local-actions.ts) と店舗管理者のプレイリスト初期化
// (players/actions.ts) の両方から使うため、server action ファイルから分離している
// ('use server' ファイルの export は全てクライアントから叩ける endpoint になるため)。

import { prisma } from './prisma';

// 表示名は `自動公開: <端末名>`。UI には基本出さない内部識別用 (DB を直接見たとき
// にどの端末のものか分かるようにする)。複数のローカル管理者が共同で使うケースは
// 想定せず、Player.createdById = local admin の 1 対 1 関係を前提とする。
const AUTO_PREFIX = '自動公開: ';

export function autoPlaylistName(playerName: string): string {
  return `${AUTO_PREFIX}${playerName}`;
}

// 端末の配信内容リストを取得 (なければ作成)。
// 「所有者」は LOCAL_ADMIN に統一する:
//  - LOCAL_ADMIN 自身が呼んだとき: ownerId = self
//  - EDITOR (店舗管理者) が呼んだとき: ownerId = 親 LOCAL_ADMIN (=> 親と店舗管理者が同じ PL を共用)
//
// 再利用するのは「この端末だけが使っている deviceLocal プレイリスト」だけ。
// 手動プレイリストが割当されている場合は (自分所有でも) 触らず、内容をコピーした
// 端末専用プレイリストを新規に分岐させる。同様に、deviceLocal でも他端末と共有
// されている場合 (旧「管理者ごとに 1 つの共有自動 PL」時代の名残データ) は再利用
// せずフォークする。1 端末への公開が他端末に波及しないようにするため。
export async function findOrCreateAutoPlaylistFor(
  ownerUserId: string,
  playerId: string,
  playerName: string,
): Promise<string> {
  const name = autoPlaylistName(playerName);
  const player = await prisma.player.findUnique({
    where: { id: playerId },
    select: {
      assignedPlaylistId: true,
      assignedPlaylist: { select: { createdById: true, name: true, deviceLocal: true } },
    },
  });
  // 割当済みが「正規所有者の端末専用プレイリスト」で、かつこの端末だけが
  // 使っているなら再利用 (端末名変更にはリネームで追従)
  if (
    player?.assignedPlaylistId &&
    player.assignedPlaylist?.createdById === ownerUserId &&
    player.assignedPlaylist.deviceLocal
  ) {
    const sharedWithOthers = await prisma.player.count({
      where: { assignedPlaylistId: player.assignedPlaylistId, id: { not: playerId } },
    });
    if (sharedWithOthers === 0) {
      if (player.assignedPlaylist.name !== name) {
        await prisma.playlist.update({
          where: { id: player.assignedPlaylistId },
          data: { name },
        });
      }
      return player.assignedPlaylistId;
    }
  }
  // 手動プレイリスト (自分/他人問わず)・共有中の端末専用プレイリスト・未割当
  // → 端末専用プレイリストを新規作成。
  // 現在割当中のプレイリストがあれば内容をコピーして「今流れているもの」を維持する。
  //
  // 注意: これは端末の割当を差し替える破壊的な分岐で、以後は分岐元を編集しても
  // この端末には一切届かなくなる。どこから分かれたかを forkedFromPlaylistId に
  // 残して、管理画面で追えるようにする。
  const created = await prisma.playlist.create({
    data: {
      name,
      createdById: ownerUserId,
      deviceLocal: true,
      forkedFromPlaylistId: player?.assignedPlaylistId ?? null,
    },
    select: { id: true },
  });
  if (player?.assignedPlaylistId) {
    const items = await prisma.playlistItem.findMany({
      where: { playlistId: player.assignedPlaylistId },
      orderBy: { orderIndex: 'asc' },
      select: { adId: true, durationOverride: true, transition: true },
    });
    if (items.length > 0) {
      await prisma.playlistItem.createMany({
        data: items.map((it, i) => ({
          playlistId: created.id,
          adId: it.adId,
          orderIndex: i,
          durationOverride: it.durationOverride,
          transition: it.transition,
        })),
      });
    }
  }
  return created.id;
}
