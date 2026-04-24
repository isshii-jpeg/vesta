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
