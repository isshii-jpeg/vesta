// 端末ごとの「自動公開プレイリスト」ヘルパ。
//
// モデル: 端末ごとに自動プレイリスト (`自動公開: <端末名>`) を 1 つ持つ。
// クイック公開 (local-actions.ts) と店舗管理者のプレイリスト初期化
// (players/actions.ts) の両方から使うため、server action ファイルから分離している
// ('use server' ファイルの export は全てクライアントから叩ける endpoint になるため)。

import { prisma } from './prisma';

// 命名規約: `自動公開: <端末名>`。複数のローカル管理者が共同で使うケースは
// 想定せず、Player.createdById = local admin の 1 対 1 関係を前提とする
// (createdById で playlist owner を引っぱれる)。
const AUTO_PREFIX = '自動公開: ';

export function autoPlaylistName(playerName: string): string {
  return `${AUTO_PREFIX}${playerName}`;
}

// 端末の自動プレイリストを取得 (なければ作成)。
// 「自動プレイリストの所有者」は LOCAL_ADMIN に統一する:
//  - LOCAL_ADMIN 自身が呼んだとき: ownerId = self
//  - EDITOR (店舗管理者) が呼んだとき: ownerId = 親 LOCAL_ADMIN (=> 親と店舗管理者が同じ PL を共用)
//
// 再利用するのは「既にこの用途で作られた自動プレイリスト」だけ。
// 手動プレイリストが割当されている場合は (自分所有でも) 触らず、内容をコピーした
// 端末専用プレイリストを新規に分岐させる。共有の手動プレイリストを複数端末に
// 割当てているとき、1 端末へのクイック公開が他端末に波及しないようにするため。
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
      assignedPlaylist: { select: { createdById: true, name: true } },
    },
  });
  // 割当済みが「正規所有者の自動プレイリスト」なら再利用 (端末名変更にはリネームで追従)。
  // ただし旧モデル (管理者ごとに 1 つの共有自動プレイリスト) の名残などで、同じ
  // 自動プレイリストが他端末にも割当たっていることがある。共有中に再利用すると
  // この端末への公開が他端末に波及するので、この端末だけが使っている場合に限る。
  if (
    player?.assignedPlaylistId &&
    player.assignedPlaylist?.createdById === ownerUserId &&
    player.assignedPlaylist.name.startsWith(AUTO_PREFIX)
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
  // 手動プレイリスト (自分/他人問わず)・共有中の自動プレイリスト・未割当
  // → 端末専用プレイリストを新規作成。
  // 現在割当中のプレイリストがあれば内容をコピーして「今流れているもの」を維持する。
  const created = await prisma.playlist.create({
    data: { name, createdById: ownerUserId },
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
