// 営業時間の変更依頼 (制限モードの施設)。
// 施設の本部 (ローカル管理者) は営業スケジュールを直接変えられないので、変更後の内容を依頼として出す。
// MatchUp (グローバル管理者) が承認すると、そのまま端末の営業スケジュールに反映される
// (updatePlayerScheduleCore を MatchUp として呼ぶ。監査ログもそこで残る)。
// 同じ端末に未処理の依頼があるときは、新しい依頼で置き換える (古いほうは取り下げ扱い)。

import { revalidatePath } from 'next/cache';
import type { AuthedUser } from '../auth';
import { prisma } from '../prisma';
import { audit } from '../audit';
import { ensureCanManagePlayer } from '../admin-scope';
import { ScheduleTimeSchema, updatePlayerScheduleCore, type PlayerScheduleInput } from './players-core';

function validate(input: PlayerScheduleInput): void {
  if (input.alwaysOn) return;
  if (input.days.length === 0) throw new Error('営業する曜日を 1 日以上選んでください');
  for (const d of input.days) {
    if (!ScheduleTimeSchema.safeParse(d.from).success || !ScheduleTimeSchema.safeParse(d.to).success) {
      throw new Error('時刻の入力に誤りがあります');
    }
  }
}

export async function createScheduleRequestCore(
  user: AuthedUser,
  playerId: string,
  input: PlayerScheduleInput,
  note: string | null,
): Promise<{ id: string }> {
  if (user.role === 'EDITOR') throw new Error('営業時間の変更は本部の管理者が依頼します');
  await ensureCanManagePlayer(user, playerId);
  validate(input);
  const player = await prisma.player.findUnique({
    where: { id: playerId },
    select: { activeScheduleJson: true },
  });
  if (!player) throw new Error('端末が見つかりません');
  const [, row] = await prisma.$transaction([
    prisma.scheduleChangeRequest.updateMany({
      where: { playerId, status: 'PENDING' },
      data: { status: 'CANCELLED', decidedAt: new Date() },
    }),
    prisma.scheduleChangeRequest.create({
      data: {
        playerId,
        requestedById: user.id,
        scheduleJson: input as object,
        beforeJson: (player.activeScheduleJson as object | null) ?? {},
        note: note?.trim().slice(0, 500) || null,
      },
    }),
  ]);
  await audit({
    user,
    action: 'SCHEDULE_REQUEST_CHANGED',
    targetKind: 'player',
    targetId: playerId,
    meta: { op: 'request', requestId: row.id, schedule: input, note: row.note },
  });
  return { id: row.id };
}

export async function cancelScheduleRequestCore(user: AuthedUser, id: string): Promise<void> {
  const row = await prisma.scheduleChangeRequest.findUnique({ where: { id } });
  if (!row || row.status !== 'PENDING') return;
  if (user.role !== 'ADMIN' && row.requestedById !== user.id) throw new Error('この依頼は取り下げられません');
  await prisma.scheduleChangeRequest.update({
    where: { id },
    data: { status: 'CANCELLED', decidedAt: new Date() },
  });
  await audit({
    user,
    action: 'SCHEDULE_REQUEST_CHANGED',
    targetKind: 'player',
    targetId: row.playerId,
    meta: { op: 'cancel', requestId: id },
  });
}

export async function decideScheduleRequestCore(
  user: AuthedUser,
  id: string,
  decision: 'APPROVED' | 'REJECTED',
  decisionNote: string | null,
): Promise<void> {
  if (user.role !== 'ADMIN') throw new Error('承認は MatchUp が行います');
  const row = await prisma.scheduleChangeRequest.findUnique({ where: { id } });
  if (!row) throw new Error('依頼が見つかりません');
  if (row.status !== 'PENDING') throw new Error('この依頼はもう処理されています');
  if (decision === 'APPROVED') {
    try {
      await updatePlayerScheduleCore(user, row.playerId, row.scheduleJson as unknown as PlayerScheduleInput);
    } catch (e) {
      // revalidatePath は Next の外 (管理 API など) では失敗するが、保存は済んでいる
      if (!(e instanceof Error) || !e.message.includes('static generation store')) throw e;
    }
  }
  await prisma.scheduleChangeRequest.update({
    where: { id },
    data: {
      status: decision,
      decidedById: user.id,
      decidedByEmail: user.email,
      decidedAt: new Date(),
      decisionNote: decisionNote?.trim().slice(0, 500) || null,
    },
  });
  await audit({
    user,
    action: 'SCHEDULE_REQUEST_CHANGED',
    targetKind: 'player',
    targetId: row.playerId,
    meta: { op: decision === 'APPROVED' ? 'approve' : 'reject', requestId: id, note: decisionNote },
  });
  revalidatePath('/admin/schedule-requests');
}

export async function countPendingScheduleRequests(): Promise<number> {
  return prisma.scheduleChangeRequest.count({ where: { status: 'PENDING' } });
}
