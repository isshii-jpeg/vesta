import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { resendInvite, cancelInvite } from './actions';

export default async function AdvertisersPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; ok?: string }>;
}) {
  const sp = await searchParams;
  const [orgs, pendingInvites] = await Promise.all([
    prisma.organization.findMany({
      where: { type: 'ADVERTISER' },
      include: { _count: { select: { users: true, ads: true } } },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.invite.findMany({
      where: { acceptedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    }),
  ]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">広告主</h1>
        <Link
          href="/admin/advertisers/new"
          className="rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
        >
          + 広告主を招待
        </Link>
      </div>

      {sp.error && (
        <div className="rounded-lg border border-brand-300 bg-brand-50 p-4 text-sm text-brand-800">
          <strong className="font-semibold">エラー: </strong>
          {sp.error}
        </div>
      )}
      {sp.ok && (
        <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-4 text-sm text-emerald-800">
          {sp.ok}
        </div>
      )}

      <section>
        <h2 className="mb-2 text-sm font-semibold text-neutral-600">登録済み</h2>
        {orgs.length === 0 ? (
          <p className="rounded-lg border border-dashed border-neutral-300 bg-white p-8 text-center text-sm text-neutral-500">
            まだ広告主がいません。
          </p>
        ) : (
          <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white">
            <table className="w-full text-sm">
              <thead className="bg-neutral-50 text-left text-neutral-600">
                <tr>
                  <th className="px-4 py-3 font-medium">組織名</th>
                  <th className="px-4 py-3 font-medium">ユーザー数</th>
                  <th className="px-4 py-3 font-medium">広告数</th>
                  <th className="px-4 py-3 font-medium">登録日</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {orgs.map((o) => (
                  <tr key={o.id}>
                    <td className="px-4 py-3 font-medium">{o.name}</td>
                    <td className="px-4 py-3">{o._count.users}</td>
                    <td className="px-4 py-3">{o._count.ads}</td>
                    <td className="px-4 py-3 text-neutral-500">
                      {o.createdAt.toLocaleDateString('ja-JP')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {pendingInvites.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-semibold text-neutral-600">招待中 (未承諾)</h2>
          <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white">
            <table className="w-full text-sm">
              <thead className="bg-neutral-50 text-left text-neutral-600">
                <tr>
                  <th className="px-4 py-3 font-medium">メールアドレス</th>
                  <th className="px-4 py-3 font-medium">送信日</th>
                  <th className="px-4 py-3 font-medium">期限</th>
                  <th className="px-4 py-3 font-medium text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {pendingInvites.map((i) => (
                  <tr key={i.id}>
                    <td className="px-4 py-3">{i.email}</td>
                    <td className="px-4 py-3 text-neutral-500">
                      {i.createdAt.toLocaleString('ja-JP')}
                    </td>
                    <td className="px-4 py-3 text-neutral-500">
                      {i.expiresAt.toLocaleDateString('ja-JP')}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-2">
                        <form action={resendInvite.bind(null, i.id)}>
                          <button
                            type="submit"
                            className="rounded-md bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700"
                          >
                            再送信
                          </button>
                        </form>
                        <form action={cancelInvite.bind(null, i.id)}>
                          <button
                            type="submit"
                            className="rounded-md border border-neutral-300 px-3 py-1.5 text-xs text-neutral-700 hover:bg-neutral-50"
                          >
                            キャンセル
                          </button>
                        </form>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-neutral-500">
            ※ 再送信は Supabase の email 送信レート制限 (Free tier: 2通/時) の影響を受けます。
            複数通必要な場合は Supabase → Authentication → Emails → SMTP Settings でカスタム SMTP を設定してください。
          </p>
        </section>
      )}
    </div>
  );
}
