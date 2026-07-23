import Link from 'next/link';
import { redirect } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import { requireAdmin, adminScopeWhere, isEditor } from '@/lib/auth';

export default async function PlaylistsListPage() {
  const user = await requireAdmin();
  // EDITOR にはプレイリスト概念を見せない (彼らはダッシュボードのクイック公開を使う)
  if (isEditor(user)) redirect('/admin');
  // deviceLocal (クイック公開の端末専用リスト) は一覧に出さない。
  // 端末詳細ページの「この端末の配信内容」から編集する。
  const playlists = await prisma.playlist.findMany({
    where: { ...adminScopeWhere(user), deviceLocal: false },
    include: {
      _count: { select: { items: true, players: true } },
      createdBy: { select: { email: true } },
    },
    orderBy: { createdAt: 'desc' },
  });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">プレイリスト</h1>
        <Link
          href="/admin/playlists/new"
          className="rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
        >
          + 新規作成
        </Link>
      </div>

      {playlists.length === 0 ? (
        <p className="rounded-lg border border-dashed border-neutral-300 bg-white p-10 text-center text-neutral-500">
          プレイリストがありません。
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-neutral-50 text-left text-neutral-600">
              <tr>
                <th className="px-4 py-3 font-medium">名前</th>
                <th className="px-4 py-3 font-medium">広告数</th>
                <th className="px-4 py-3 font-medium">割当端末</th>
                <th className="px-4 py-3 font-medium">作成者</th>
                <th className="px-4 py-3 font-medium">作成日</th>
                <th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {playlists.map((p) => (
                <tr key={p.id}>
                  <td className="px-4 py-3 font-medium">{p.name}</td>
                  <td className="px-4 py-3">{p._count.items}</td>
                  <td className="px-4 py-3">{p._count.players} 台</td>
                  <td className="px-4 py-3 text-neutral-500">{p.createdBy.email}</td>
                  <td className="px-4 py-3 text-neutral-500">
                    {p.createdAt.toLocaleDateString('ja-JP')}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link href={`/admin/playlists/${p.id}`} className="text-brand-700 hover:underline">
                      編集
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
