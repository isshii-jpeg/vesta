// 緊急のお知らせ: 選んだ端末の画面いっぱいに文字のお知らせを重ねる。
// 60 分たつと自動で消える (止めるボタンで先に消せる)。施設の本部 (ローカル管理者) と MatchUp が出せる。
// 端末へは /api/player/config の emergency で届き、出し始め・止めたときは設定の再取得を積んで
// 1 分以内に反映させる。消える時刻は端末側でも endsAt を見て判断する。

import { z } from 'zod';
import type { AuthedUser } from '../auth';
import { prisma } from '../prisma';
import { audit } from '../audit';
import { enqueueConfigRefreshForPlayers } from '../player-refresh';

export const EMERGENCY_DURATION_MIN = 60;

const CreateSchema = z.object({
  message: z.string().trim().min(1).max(120),
  playerIds: z.array(z.string().min(1)).min(1).max(500),
});

// この人が出せる端末 (ローカル管理者は自分の端末、MatchUp は全端末)
async function ownedPlayerIds(user: AuthedUser, ids: string[]): Promise<string[]> {
  if (user.role === 'EDITOR') throw new Error('緊急のお知らせは本部の管理者が出します');
  const rows = await prisma.player.findMany({
    where: user.role === 'ADMIN' ? { id: { in: ids } } : { id: { in: ids }, createdById: user.id },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

export async function createEmergencyNoticeCore(
  user: AuthedUser,
  input: { message: string; playerIds: string[] },
): Promise<{ id: string; playerCount: number }> {
  const parsed = CreateSchema.safeParse(input);
  if (!parsed.success) throw new Error('お知らせの文 (120 文字まで) と端末を選んでください');
  const playerIds = await ownedPlayerIds(user, parsed.data.playerIds);
  if (playerIds.length === 0) throw new Error('出せる端末がありません');
  const now = new Date();
  const row = await prisma.emergencyNotice.create({
    data: {
      message: parsed.data.message,
      playerIds,
      startsAt: now,
      endsAt: new Date(now.getTime() + EMERGENCY_DURATION_MIN * 60 * 1000),
      createdById: user.id,
    },
  });
  await audit({
    user,
    action: 'EMERGENCY_NOTICE_CHANGED',
    targetKind: 'emergencyNotice',
    targetId: row.id,
    meta: { op: 'start', message: row.message, playerIds, endsAt: row.endsAt.toISOString() },
  });
  await enqueueConfigRefreshForPlayers(playerIds, user);
  return { id: row.id, playerCount: playerIds.length };
}

export async function stopEmergencyNoticeCore(user: AuthedUser, id: string): Promise<void> {
  const row = await prisma.emergencyNotice.findUnique({ where: { id } });
  if (!row) throw new Error('お知らせが見つかりません');
  if (user.role !== 'ADMIN' && row.createdById !== user.id) {
    // 同じ施設の別の本部アカウントは無いので、出した本人と MatchUp だけが止められる
    throw new Error('このお知らせは止められません');
  }
  if (row.cancelledAt || row.endsAt <= new Date()) return;
  await prisma.emergencyNotice.update({ where: { id }, data: { cancelledAt: new Date() } });
  await audit({
    user,
    action: 'EMERGENCY_NOTICE_CHANGED',
    targetKind: 'emergencyNotice',
    targetId: id,
    meta: { op: 'stop', message: row.message, playerIds: row.playerIds },
  });
  await enqueueConfigRefreshForPlayers(row.playerIds, user);
}

// 今この端末に出すお知らせ (いちばん新しいもの 1 件)
export async function activeEmergencyFor(
  playerId: string,
  now: Date,
): Promise<{ id: string; message: string; endsAt: Date } | null> {
  const row = await prisma.emergencyNotice.findFirst({
    where: {
      playerIds: { has: playerId },
      cancelledAt: null,
      startsAt: { lte: now },
      endsAt: { gt: now },
    },
    orderBy: { startsAt: 'desc' },
    select: { id: true, message: true, endsAt: true },
  });
  return row;
}

// 本部の画面用: 自分が出した、まだ出ているお知らせ
export async function listActiveEmergencies(user: AuthedUser, now: Date) {
  return prisma.emergencyNotice.findMany({
    where: {
      ...(user.role === 'ADMIN' ? {} : { createdById: user.id }),
      cancelledAt: null,
      endsAt: { gt: now },
    },
    orderBy: { startsAt: 'desc' },
    take: 20,
  });
}
