// 登録されていない APIキーで接続してきている端末 (lib/player-auth.ts が記録) を、
// 管理者が既存の端末のキーとして登録する。
//
// 使いどころ: 端末の localStorage が古いキーに戻った等で「APIキーが無効です」のまま
// 止まった端末を、現地の操作なしで復帰させる。登録すると端末が今持っているキーが
// そのまま有効になり、それまでのキーは失効する。平文のキーはサーバに来ても保存しない。
import { prisma } from './prisma';

export const UNKNOWN_KEY_WINDOW_MS = 24 * 60 * 60_000;

export async function listRecentUnknownKeys() {
  const since = new Date(Date.now() - UNKNOWN_KEY_WINDOW_MS);
  // 古い記録は消しておく
  await prisma.unknownPlayerKey.deleteMany({
    where: { lastSeenAt: { lt: new Date(Date.now() - 7 * UNKNOWN_KEY_WINDOW_MS) } },
  });
  return prisma.unknownPlayerKey.findMany({
    where: { lastSeenAt: { gt: since } },
    orderBy: { lastSeenAt: 'desc' },
    take: 20,
  });
}

export async function adoptUnknownKey(playerId: string, keyHash: string): Promise<void> {
  const row = await prisma.unknownPlayerKey.findUnique({ where: { keyHash } });
  if (!row) throw new Error('この接続の記録が見つかりません (すでに登録済みか、期限切れです)');
  const taken = await prisma.player.findUnique({ where: { apiKeyHash: keyHash } });
  if (taken) throw new Error(`このキーはすでに端末「${taken.name}」に登録されています`);
  await prisma.$transaction([
    prisma.player.update({ where: { id: playerId }, data: { apiKeyHash: keyHash } }),
    prisma.unknownPlayerKey.delete({ where: { keyHash } }),
  ]);
}
