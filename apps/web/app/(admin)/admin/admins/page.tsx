import Link from 'next/link';
import { requireGlobalAdmin } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { deleteAdmin, resetAdminMfa, setFacilityRestricted } from './actions';
import { PasswordReveal } from './password-reveal';

export const dynamic = 'force-dynamic';

export default async function AdminsPage({
  searchParams,
}: {
  searchParams: Promise<{ pw?: string; pwEmail?: string; error?: string; ok?: string }>;
}) {
  const me = await requireGlobalAdmin();
  const sp = await searchParams;

  const admins = await prisma.user.findMany({
    where: { role: { in: ['ADMIN', 'LOCAL_ADMIN'] } },
    orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
  });
  const globalCount = admins.filter((a) => a.role === 'ADMIN').length;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">管理者</h1>
        <Link
          href="/admin/admins/new"
          className="rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
        >
          + 管理者を追加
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

      {sp.pw && sp.pwEmail && <PasswordReveal email={sp.pwEmail} password={sp.pw} />}

      <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-neutral-50 text-left text-neutral-600">
            <tr>
              <th className="px-4 py-3 font-medium">メールアドレス</th>
              <th className="px-4 py-3 font-medium">ロール</th>
              <th className="px-4 py-3 font-medium">2段階認証</th>
              <th className="px-4 py-3 font-medium" title="オンの施設では、端末の設定と再読込以外のリモート操作は MatchUp だけが行います">
                制限モード
              </th>
              <th className="px-4 py-3 font-medium">追加日</th>
              <th className="px-4 py-3"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {admins.map((a) => {
              const isGlobal = a.role === 'ADMIN';
              const lastGlobal = isGlobal && globalCount <= 1;
              return (
                <tr key={a.id}>
                  <td className="px-4 py-3 font-medium">
                    {a.email}
                    {a.id === me.id && (
                      <span className="ml-2 rounded bg-emerald-100 px-2 py-0.5 text-xs text-emerald-700">
                        自分
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={
                        'rounded px-2 py-0.5 text-xs ' +
                        (isGlobal
                          ? 'bg-brand-100 text-brand-700'
                          : 'bg-neutral-100 text-neutral-700')
                      }
                    >
                      {isGlobal ? 'グローバル管理者' : 'ローカル管理者'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-neutral-600">
                    {a.mfaMethod === 'TOTP'
                      ? '認証アプリ'
                      : a.mfaMethod === 'EMAIL'
                        ? 'メール'
                        : isGlobal
                          ? <span className="text-amber-700">未設定 (次回ログイン時に設定)</span>
                          : <span className="text-neutral-400">—</span>}
                  </td>
                  <td className="px-4 py-3">
                    {isGlobal ? (
                      <span className="text-neutral-400">—</span>
                    ) : (
                      <form action={setFacilityRestricted.bind(null, a.id)} className="flex items-center gap-2">
                        <input type="hidden" name="next" value={a.facilityRestricted ? '' : 'on'} />
                        <span
                          className={
                            'rounded px-2 py-0.5 text-xs ' +
                            (a.facilityRestricted ? 'bg-amber-100 text-amber-800' : 'bg-neutral-100 text-neutral-500')
                          }
                        >
                          {a.facilityRestricted ? 'オン' : 'オフ'}
                        </span>
                        <button
                          type="submit"
                          className="rounded border border-neutral-300 px-2 py-0.5 text-xs text-neutral-700 hover:bg-neutral-50"
                        >
                          {a.facilityRestricted ? 'オフにする' : 'オンにする'}
                        </button>
                      </form>
                    )}
                  </td>
                  <td className="px-4 py-3 text-neutral-500">
                    {a.createdAt.toLocaleDateString('ja-JP')}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex justify-end gap-2">
                      {a.id !== me.id && a.mfaMethod && (
                        <form action={resetAdminMfa.bind(null, a.id)}>
                          <button
                            type="submit"
                            className="rounded border border-neutral-300 px-2 py-1 text-xs text-neutral-700 hover:bg-neutral-50"
                          >
                            2段階認証リセット
                          </button>
                        </form>
                      )}
                      {a.id !== me.id && !lastGlobal ? (
                        <form action={deleteAdmin.bind(null, a.id)}>
                          <button
                            type="submit"
                            className="rounded border border-brand-300 px-2 py-1 text-xs text-brand-700 hover:bg-brand-50"
                          >
                            削除
                          </button>
                        </form>
                      ) : null}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-neutral-500">
        ※ 追加されたユーザーは初回ログイン後に <Link href="/auth/update-password" className="underline">パスワード設定画面</Link> で
        自分の好きな値に変更してください。
      </p>
    </div>
  );
}
