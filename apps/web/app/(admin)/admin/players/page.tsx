import Link from 'next/link';
import { redirect } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import { deriveStatus, formatLastSeen } from '@/lib/player-status';
import { parseSchedule, isWithinSchedule } from '@/lib/schedule';
import { AutoRefresh } from '@/components/auto-refresh';
import { requireAdmin, adminScopeWhere, isEditor, editorPlayerScope } from '@/lib/auth';

export const dynamic = 'force-dynamic';

const TIER_LABEL: Record<string, string> = { TIER_A: 'A', TIER_B: 'B', TIER_C: 'C' };
const STATUS_COLOR: Record<string, string> = {
  ONLINE: 'bg-emerald-100 text-emerald-700',
  OFFLINE: 'bg-neutral-100 text-neutral-700',
};

export default async function PlayersListPage() {
  const user = await requireAdmin();
  const editor = isEditor(user);
  // EDITOR は editorAssignments 経由でスコープ。他は createdById ベース。
  const playerWhere = editor ? editorPlayerScope(user) : adminScopeWhere(user);
  const players = await prisma.player.findMany({
    where: playerWhere,
    orderBy: { createdAt: 'desc' },
    include: { currentAd: { select: { id: true, title: true } } },
  });

  // 店舗管理者で担当端末が 1 台だけなら、一覧を挟まず詳細 (プレイリスト画面) へ直行
  if (editor && players.length === 1) {
    redirect(`/admin/players/${players[0]!.id}`);
  }

  return (
    <div className="space-y-6">
      <AutoRefresh intervalMs={30_000} />

      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">端末</h1>
          <p className="mt-1 text-xs text-neutral-500">30秒ごとに自動更新</p>
        </div>
        {!editor && (
          <Link
            href="/admin/players/new"
            className="rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
          >
            + 端末を追加
          </Link>
        )}
      </div>

      {players.length === 0 ? (
        <p className="rounded-lg border border-dashed border-neutral-300 bg-white p-10 text-center text-neutral-500">
          端末が登録されていません。
        </p>
      ) : (
        <>
        {/* モバイル: カード表示 */}
        <ul className="space-y-3 md:hidden">
          {players.map((p) => {
            const status = deriveStatus(p.lastSeenAt);
            const awake = isWithinSchedule(parseSchedule(p.activeScheduleJson));
            return (
              <li key={p.id}>
                <Link
                  href={`/admin/players/${p.id}`}
                  className="flex gap-3 rounded-lg border border-neutral-200 bg-white p-3 active:bg-neutral-50"
                >
                  {p.lastScreenshotAt ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={`/api/admin/screenshot/${p.id}`}
                      alt=""
                      className="aspect-video w-24 shrink-0 rounded border border-neutral-200 bg-neutral-950 object-cover"
                    />
                  ) : (
                    <div className="aspect-video w-24 shrink-0 rounded border border-dashed border-neutral-300 bg-neutral-50 text-center text-[10px] leading-[3.5] text-neutral-400">
                      画像なし
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">
                      {p.location ?? p.name}
                    </div>
                    <div className="mt-0.5 truncate text-xs text-neutral-500">
                      {p.name}
                      {p.area ? ` · ${p.area}` : ''}
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <span className={`rounded px-2 py-0.5 text-xs ${STATUS_COLOR[status]}`}>
                        {status}
                      </span>
                      {!awake && (
                        <span className="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-700">
                          休止中
                        </span>
                      )}
                      <span className="text-xs text-neutral-500">
                        {formatLastSeen(p.lastSeenAt)}
                      </span>
                    </div>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>

        {/* デスクトップ: テーブル表示 */}
        <div className="hidden overflow-hidden rounded-lg border border-neutral-200 bg-white md:block">
          <table className="w-full text-sm">
            <thead className="bg-neutral-50 text-left text-neutral-600">
              <tr>
                <th className="px-4 py-3 font-medium">画面</th>
                <th className="px-4 py-3 font-medium">設置場所</th>
                <th className="px-4 py-3 font-medium">エリア</th>
                <th className="px-4 py-3 font-medium">名前</th>
                <th className="px-4 py-3 font-medium">タイプ</th>
                <th className="px-4 py-3 font-medium">ティア</th>
                <th className="px-4 py-3 font-medium">モード</th>
                <th className="px-4 py-3 font-medium">状態</th>
                <th className="px-4 py-3 font-medium">再生中</th>
                <th className="px-4 py-3 font-medium">最終接続</th>
                <th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {players.map((p) => {
                const status = deriveStatus(p.lastSeenAt);
                const awake = isWithinSchedule(parseSchedule(p.activeScheduleJson));
                return (
                  <tr key={p.id}>
                    <td className="px-4 py-3">
                      {p.lastScreenshotAt ? (
                        <Link href={`/admin/players/${p.id}/screen`} className="block w-24">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={`/api/admin/screenshot/${p.id}`}
                            alt=""
                            className="aspect-video w-24 rounded border border-neutral-200 bg-neutral-950 object-cover"
                          />
                        </Link>
                      ) : (
                        <div className="aspect-video w-24 rounded border border-dashed border-neutral-300 bg-neutral-50 text-center text-[10px] leading-[3.5] text-neutral-400">
                          画像なし
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 font-medium">{p.location ?? '—'}</td>
                    <td className="px-4 py-3 text-neutral-600">
                      {p.area ? (
                        <span className="rounded bg-neutral-100 px-2 py-0.5 text-xs text-neutral-700">
                          {p.area}
                        </span>
                      ) : (
                        <span className="text-neutral-400">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-neutral-500">{p.name}</td>
                    <td className="px-4 py-3">{p.type}</td>
                    <td className="px-4 py-3">{TIER_LABEL[p.tier]}</td>
                    <td className="px-4 py-3">
                      {p.mode === 'PLAYLIST' ? 'プレイリスト' : 'ダイナミック'}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-col gap-1">
                        <span className={`inline-flex w-fit rounded px-2 py-0.5 text-xs ${STATUS_COLOR[status]}`}>
                          {status}
                        </span>
                        {!awake && (
                          <span className="inline-flex w-fit rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-700">
                            休止中
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-neutral-600">
                      {status === 'ONLINE' && awake && p.currentAd ? (
                        <span className="line-clamp-1" title={p.currentAd.title}>
                          {p.currentAd.title}
                        </span>
                      ) : (
                        <span className="text-neutral-400">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-neutral-500">
                      {formatLastSeen(p.lastSeenAt)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link href={`/admin/players/${p.id}`} className="text-brand-700 hover:underline">
                        詳細
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        </>
      )}
    </div>
  );
}
