// Audit log ヘルパー
//
// ログ書き込み失敗で本処理を止めないよう catch して swallow するが、
// console.error で必ず Vercel ログには残す (運用時に拾えるように)。
import { prisma } from './prisma';
import type { AuditAction } from '@prisma/client';
import type { AuthedUser } from './auth';

export type AuditEntry = {
  user?: AuthedUser | null;
  action: AuditAction;
  targetKind?: string;
  targetId?: string;
  meta?: Record<string, unknown>;
};

// 端末設定の変更を before/after つきで記録する。
// 「端末に何が出るか」を変える操作 (割当・時間帯スロット・モード・稼働スケジュール・広告挿入) は
// 全てここを通す。値が変わっていないときは書かない (保存ボタン連打でログが埋まらないよう)。
export async function auditPlayerSetting(
  user: AuthedUser | null,
  playerId: string,
  field: 'assignment' | 'playlistSlots' | 'mode' | 'schedule' | 'adInsertion' | 'display' | 'wbgt',
  before: unknown,
  after: unknown,
): Promise<void> {
  if (JSON.stringify(before) === JSON.stringify(after)) return;
  await audit({
    user,
    action: 'PLAYER_SETTINGS_CHANGED',
    targetKind: 'player',
    targetId: playerId,
    meta: { field, before, after },
  });
}

export async function audit(entry: AuditEntry): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        userId: entry.user?.id ?? null,
        userEmail: entry.user?.email ?? null,
        orgId: entry.user?.orgId ?? null,
        action: entry.action,
        targetKind: entry.targetKind ?? null,
        targetId: entry.targetId ?? null,
        metaJson: (entry.meta as object | undefined) ?? {},
      },
    });
  } catch (e) {
    console.error('[audit] failed to write:', e, entry);
  }
}
