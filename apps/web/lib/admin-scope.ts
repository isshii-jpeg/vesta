// 管理画面の各リソース (Player / Playlist / Ad) に対するスコープチェック。
//
// - グローバル管理者: 全リソースを管理可能
// - ローカル管理者: 自分が作成 (createdById = self.id) したリソースのみ管理可能
//
// 各 server action の入口で呼んで、所有者でない場合は例外を投げる。
// 表示専用のスコープフィルタは lib/auth.ts の adminScopeWhere() を使う。

import { prisma } from './prisma';
import type { AuthedUser } from './auth';

class ScopeError extends Error {
  constructor() {
    super('権限がありません');
  }
}

function isGlobal(user: AuthedUser) {
  return user.role === 'ADMIN';
}

export async function ensureCanManagePlayer(user: AuthedUser, playerId: string): Promise<void> {
  if (isGlobal(user)) return;
  const row = await prisma.player.findUnique({
    where: { id: playerId },
    select: { createdById: true },
  });
  if (!row || row.createdById !== user.id) throw new ScopeError();
}

export async function ensureCanManagePlaylist(user: AuthedUser, playlistId: string): Promise<void> {
  if (isGlobal(user)) return;
  const row = await prisma.playlist.findUnique({
    where: { id: playlistId },
    select: { createdById: true },
  });
  if (!row || row.createdById !== user.id) throw new ScopeError();
}

export async function ensureCanManageAd(user: AuthedUser, adId: string): Promise<void> {
  if (isGlobal(user)) return;
  const row = await prisma.ad.findUnique({
    where: { id: adId },
    select: { createdById: true },
  });
  if (!row || row.createdById !== user.id) throw new ScopeError();
}

// 所有者割当ドロップダウンの選択肢に使う「管理者ユーザー一覧」を取得する。
// グローバル / ローカル 両方の管理者を返す (null = 未割当)。
export async function listAssignableAdmins(): Promise<
  { id: string; email: string; role: 'ADMIN' | 'LOCAL_ADMIN' }[]
> {
  const users = await prisma.user.findMany({
    where: { role: { in: ['ADMIN', 'LOCAL_ADMIN'] } },
    select: { id: true, email: true, role: true },
    orderBy: [{ role: 'asc' }, { email: 'asc' }],
  });
  return users.map((u) => ({
    id: u.id,
    email: u.email,
    role: u.role as 'ADMIN' | 'LOCAL_ADMIN',
  }));
}
