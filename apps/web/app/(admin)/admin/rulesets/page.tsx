import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { requireGlobalAdmin } from '@/lib/auth';

export default async function RulesetsListPage() {
  await requireGlobalAdmin();
  const rulesets = await prisma.ruleset.findMany({
    include: {
      _count: { select: { rulesetAds: true, players: true } },
    },
    orderBy: { createdAt: 'desc' },
  });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">ルールセット (動的配信)</h1>
        <Link
          href="/admin/rulesets/new"
          className="rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
        >
          + 新規作成
        </Link>
      </div>

      <p className="text-sm text-neutral-600">
        Player が DYNAMIC モードの時にどの広告を選ぶか決めるルール。Phase 4
        でカメラ属性と組み合わせて評価される。
      </p>

      {rulesets.length === 0 ? (
        <p className="rounded-lg border border-dashed border-neutral-300 bg-white p-10 text-center text-neutral-500">
          ルールセットがありません。
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-neutral-50 text-left text-neutral-600">
              <tr>
                <th className="px-4 py-3 font-medium">名前</th>
                <th className="px-4 py-3 font-medium">広告数</th>
                <th className="px-4 py-3 font-medium">割当端末</th>
                <th className="px-4 py-3 font-medium">作成日</th>
                <th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {rulesets.map((r) => (
                <tr key={r.id}>
                  <td className="px-4 py-3 font-medium">{r.name}</td>
                  <td className="px-4 py-3">{r._count.rulesetAds}</td>
                  <td className="px-4 py-3">{r._count.players} 台</td>
                  <td className="px-4 py-3 text-neutral-500">
                    {r.createdAt.toLocaleDateString('ja-JP')}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link href={`/admin/rulesets/${r.id}`} className="text-brand-700 hover:underline">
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
