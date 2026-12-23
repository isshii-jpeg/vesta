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
  // 店舗管理者 (EDITOR): 自分の担当端末に割り当てられているプレイリストなら編集可
  if (user.role === 'EDITOR') {
    const assigned = await prisma.player.findFirst({
      where: {
        assignedPlaylistId: playlistId,
        editorAssignments: { some: { editorUserId: user.id } },
      },
      select: { id: true },
    });
    if (!assigned) throw new ScopeError();
    return;
  }
  const row = await prisma.playlist.findUnique({
    where: { id: playlistId },
    select: { createdById: true },
  });
  if (!row || row.createdById !== user.id) throw new ScopeError();
}

// WBGT 設定の編集可否。ensureCanManagePlayer と違い、店舗管理者 (EDITOR) にも
// 「担当端末 かつ storeWbgtEnabled が ON」の条件付きで開放する。
export async function ensureCanEditWbgt(user: AuthedUser, playerId: string): Promise<void> {
  if (isGlobal(user)) return;
  const row = await prisma.player.findUnique({
    where: { id: playerId },
    select: {
      createdById: true,
      storeWbgtEnabled: true,
      editorAssignments: { where: { editorUserId: user.id }, select: { editorUserId: true } },
    },
  });
  if (!row) throw new ScopeError();
  if (user.role === 'EDITOR') {
    if (!row.storeWbgtEnabled || row.editorAssignments.length === 0) throw new ScopeError();
    return;
  }
  if (row.createdById !== user.id) throw new ScopeError();
}

// 端末のページを見てよいか (表示用)。ADMIN は全部、LOCAL_ADMIN は自分の端末、
// EDITOR は担当の端末。
export async function canViewPlayer(user: AuthedUser, playerId: string): Promise<boolean> {
  if (isGlobal(user)) return true;
  const row = await prisma.player.findUnique({
    where: { id: playerId },
    select: {
      createdById: true,
      editorAssignments: { where: { editorUserId: user.id }, select: { editorUserId: true } },
    },
  });
  if (!row) return false;
  if (user.role === 'EDITOR') return row.editorAssignments.length > 0;
  return row.createdById === user.id;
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
