// 配信内容を変更したとき、影響を受ける端末に FORCE_CONFIG_REFRESH を積む。
//
// 背景: 端末は /api/player/config を 5 分間隔でポーリングするだけで、プレイリスト編集
// はどこからもプッシュされていなかった (WBGT 設定変更だけがコマンドを積んでいた)。
// 反映が最大 5 分遅れるうえ、「反映されないのか、壊れているのか」を切り分けられない。
// コマンドは heartbeat (60 秒) に相乗りするので、これで最大 1 分に縮まる。

import { prisma } from './prisma';
import { parsePlaylistSlots } from './playlist-slots';

type Issuer = { id: string; email: string } | null;

// このプレイリストを参照している端末 ID を集める。
// - assignedPlaylistId (割当デフォルト)
// - playlistSlotsJson の時間帯スロット (今マッチしていなくても、後でマッチする)
async function playerIdsUsingPlaylist(playlistId: string): Promise<string[]> {
  // スロットは Json 列なので DB 側で絞らず全件引いて JS で判定する。
  // Prisma の Json フィルタ (NOT + equals) は null 扱いの差で取りこぼす可能性があり、
  // ここで取りこぼすと「編集しても端末に届かない」という今回と同じ症状を再生産する。
  // サイネージの端末数なら全件取得のコストは問題にならない。
  const candidates = await prisma.player.findMany({
    select: { id: true, assignedPlaylistId: true, playlistSlotsJson: true },
  });
  return candidates
    .filter(
      (p) =>
        p.assignedPlaylistId === playlistId ||
        parsePlaylistSlots(p.playlistSlotsJson).some((s) => s.playlistId === playlistId),
    )
    .map((p) => p.id);
}

// 指定した端末群に FORCE_CONFIG_REFRESH を積む。
// 既に未処理の同種コマンドが積まれている端末は飛ばす (連続編集でキューが膨らむのを防ぐ)。
export async function enqueueConfigRefreshForPlayers(
  playerIds: string[],
  issuer: Issuer,
): Promise<number> {
  if (playerIds.length === 0) return 0;
  const pending = await prisma.playerCommand.findMany({
    where: {
      playerId: { in: playerIds },
      type: 'FORCE_CONFIG_REFRESH',
      completedAt: null,
      status: { in: ['PENDING', 'ACKED'] },
    },
    select: { playerId: true },
  });
  const alreadyQueued = new Set(pending.map((c) => c.playerId));
  const targets = playerIds.filter((id) => !alreadyQueued.has(id));
  if (targets.length === 0) return 0;

  await prisma.playerCommand.createMany({
    data: targets.map((playerId) => ({
      playerId,
      type: 'FORCE_CONFIG_REFRESH' as const,
      payloadJson: {},
      issuedById: issuer?.id ?? null,
      issuedByEmail: issuer?.email ?? null,
    })),
  });
  return targets.length;
}

export async function enqueueConfigRefreshForPlaylist(
  playlistId: string,
  issuer: Issuer,
): Promise<number> {
  const ids = await playerIdsUsingPlaylist(playlistId);
  return enqueueConfigRefreshForPlayers(ids, issuer);
}

// この素材を流しうる端末 ID。素材を含むプレイリストを使う端末と、運営広告の挿入プールに
// 入っているなら全端末 (挿入先の判定は配信時なので、ここでは絞らない)。
export async function playerIdsUsingAd(adId: string): Promise<string[]> {
  const [items, insertion] = await Promise.all([
    prisma.playlistItem.findMany({ where: { adId }, select: { playlistId: true }, distinct: ['playlistId'] }),
    prisma.insertionAd.findFirst({ where: { adId, enabled: true }, select: { id: true } }),
  ]);
  if (insertion) {
    return (await prisma.player.findMany({ select: { id: true } })).map((p) => p.id);
  }
  const ids = new Set<string>();
  for (const it of items) for (const id of await playerIdsUsingPlaylist(it.playlistId)) ids.add(id);
  return [...ids];
}
