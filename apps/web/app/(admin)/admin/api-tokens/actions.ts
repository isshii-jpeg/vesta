'use server';

import { revalidatePath } from 'next/cache';
import { requireGlobalAdmin } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { audit } from '@/lib/audit';
import { generateAdminApiToken } from '@/lib/admin-api-auth';

export type IssueState = { token?: string; error?: string };

// 発行したプレーン値はこの戻り値でだけ画面に渡す (URL やログには載せない)。
export async function issueAdminApiToken(_prev: IssueState, formData: FormData): Promise<IssueState> {
  const user = await requireGlobalAdmin();
  const name = String(formData.get('name') ?? '').trim();
  if (!name || name.length > 60) return { error: '用途名を 1〜60 文字で入力してください' };
  const scope = formData.get('scope') === 'WRITE' ? 'WRITE' : 'READ';
  const { plaintext, hash } = generateAdminApiToken();
  const row = await prisma.adminApiToken.create({
    data: { userId: user.id, name, tokenHash: hash, scope },
  });
  await audit({
    user,
    action: 'AD_INSERTION_CHANGED',
    targetKind: 'adminApiToken',
    targetId: row.id,
    meta: { op: 'token_issue', name, scope },
  });
  revalidatePath('/admin/api-tokens');
  return { token: plaintext };
}

export async function revokeAdminApiToken(tokenId: string) {
  const user = await requireGlobalAdmin();
  const row = await prisma.adminApiToken.findUnique({ where: { id: tokenId } });
  if (!row || row.revokedAt) return;
  await prisma.adminApiToken.update({ where: { id: tokenId }, data: { revokedAt: new Date() } });
  await audit({
    user,
    action: 'AD_INSERTION_CHANGED',
    targetKind: 'adminApiToken',
    targetId: tokenId,
    meta: { op: 'token_revoke', name: row.name },
  });
  revalidatePath('/admin/api-tokens');
}
