// 管理 API トークン (グローバル管理者専用)。
// ローカルの MCP サーバ (packages/admin-mcp) から /api/admin-api/* を叩くためのトークンを発行・失効する。

import { requireGlobalAdmin } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { formatJst } from '@/lib/ad-insertion';
import { SubmitButton } from '@/components/submit-button';
import { revokeAdminApiToken } from './actions';
import { IssueTokenForm } from './issue-form';

export const dynamic = 'force-dynamic';

export default async function ApiTokensPage() {
  await requireGlobalAdmin();
  const tokens = await prisma.adminApiToken.findMany({
    include: { user: { select: { email: true } } },
    orderBy: { createdAt: 'desc' },
  });

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold">管理 API トークン</h1>
        <p className="mt-1 text-sm text-neutral-600">
          Claude Code などから MCP 経由で広告挿入を操作するためのトークンです。
          トークンを持っていれば、グローバル管理者と同じ権限で挿入広告の追加・変更ができます。
          使わなくなったものは失効してください。
        </p>
      </div>

      <section className="rounded-lg border border-neutral-200 bg-white p-6">
        <h2 className="text-lg font-semibold">新しく発行</h2>
        <div className="mt-3">
          <IssueTokenForm />
        </div>
      </section>

      <section className="rounded-lg border border-neutral-200 bg-white p-6">
        <h2 className="text-lg font-semibold">発行済み</h2>
        {tokens.length === 0 ? (
          <p className="mt-3 text-sm text-neutral-500">まだありません。</p>
        ) : (
          <ul className="mt-3 divide-y divide-neutral-100 text-sm">
            {tokens.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div>
                  <span className="font-medium">{t.name}</span>
                  <span className="ml-2 text-xs text-neutral-500">
                    {t.user.email} · 発行 {formatJst(t.createdAt)} · 最終利用{' '}
                    {t.lastUsedAt ? formatJst(t.lastUsedAt) : 'なし'}
                  </span>
                </div>
                {t.revokedAt ? (
                  <span className="text-xs text-neutral-500">失効済み ({formatJst(t.revokedAt)})</span>
                ) : (
                  <form action={revokeAdminApiToken.bind(null, t.id)}>
                    <SubmitButton variant="secondary" size="sm" pendingText="失効中…">
                      失効
                    </SubmitButton>
                  </form>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
