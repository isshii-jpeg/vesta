import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { WBGT_SOURCE_META, parseWbgtConfig, LEVEL_LABEL } from '@/lib/wbgt';
import { getTokyoWbgtSourceState } from '@/lib/wbgt-source';
import { loadWbgtResolveContext, resolveWbgtFromContext } from '@/lib/wbgt-resolve';
import { deriveStatus } from '@/lib/player-status';
import { AutoRefresh } from '@/components/auto-refresh';
import { requireAdmin, adminScopeWhere, isEditor, editorPlayerScope } from '@/lib/auth';

export const dynamic = 'force-dynamic';

type Row = {
  player: { id: string; name: string; location: string | null };
  enabled: boolean;
  prefecture: string | null;
  source: string; // 表示元のラベル (例: "東京都 最大値" / "新宿 観測点")
  wbgtC: number | null;
  level: 1 | 2 | 3 | 4 | 5 | null;
  measuredAt: Date | null;
  online: 'ONLINE' | 'OFFLINE';
};

const LEVEL_BADGE: Record<1 | 2 | 3 | 4 | 5, string> = {
  1: 'bg-sky-100 text-sky-800',
  2: 'bg-cyan-100 text-cyan-800',
  3: 'bg-yellow-100 text-yellow-800',
  4: 'bg-orange-100 text-orange-800',
  5: 'bg-red-100 text-red-800',
};

export default async function WbgtDashboardPage() {
  const user = await requireAdmin();
  const globalAdmin = user.role === 'ADMIN';
  const where = isEditor(user) ? editorPlayerScope(user) : adminScopeWhere(user);
  const players = await prisma.player.findMany({
    where,
    orderBy: { createdAt: 'desc' },
  });

  // 全端末分の最新 WBGT を取得。端末ごとにクエリすると N+1 になるので、
  // 直近ぶんを 1 回だけ引いて lib/wbgt-resolve.ts でメモリ突合する。
  // 取得元 (環境省 / 東京暑さマップ) の判定も同じところに寄せてあるので、
  // ここは切替を意識しなくてよい。
  const sourceState = await getTokyoWbgtSourceState();
  const ctx = await loadWbgtResolveContext(sourceState.source);

  const rows: Row[] = players.map((p) => {
    const cfg = parseWbgtConfig(p.wbgtConfigJson);
    const online = deriveStatus(p.lastSeenAt);
    const base = {
      player: { id: p.id, name: p.name, location: p.location },
      prefecture: cfg.prefecture ?? null,
      online,
    };
    if (!cfg.enabled || !cfg.prefecture) {
      return { ...base, enabled: false, source: '—', wbgtC: null, level: null, measuredAt: null };
    }
    const resolved = resolveWbgtFromContext(ctx, cfg);
    if (!resolved) {
      return { ...base, enabled: true, source: `${cfg.prefecture} (データ未取得)`, wbgtC: null, level: null, measuredAt: null };
    }
    return {
      ...base,
      enabled: true,
      source: resolved.label,
      wbgtC: resolved.wbgtC,
      level: resolved.level,
      measuredAt: resolved.measuredAt,
    };
  });

  const enabledRows = rows.filter((r) => r.enabled);
  const disabledRows = rows.filter((r) => !r.enabled);

  // 警戒/厳重警戒/危険の端末数 (一覧上部のサマリ用)
  const warnCount = enabledRows.filter((r) => r.level !== null && r.level >= 3).length;
  const severeCount = enabledRows.filter((r) => r.level !== null && r.level >= 4).length;
  const dangerCount = enabledRows.filter((r) => r.level === 5).length;

  return (
    <div className="space-y-6">
      <AutoRefresh intervalMs={30_000} />

      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">熱中症指数 (WBGT)</h1>
          <p className="mt-1 text-xs text-neutral-500">
            30秒ごとに自動更新 · 全国: {WBGT_SOURCE_META.MOE.label} · 東京都:{' '}
            {WBGT_SOURCE_META[sourceState.source].label}
          </p>
        </div>
        {globalAdmin && (
          <Link
            href="/admin/system/wbgt-source"
            className="shrink-0 rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-700 hover:bg-neutral-50"
          >
            取得元を切り替える
          </Link>
        )}
      </div>

      {enabledRows.length > 0 && (
        <div className="grid grid-cols-3 gap-4">
          <SummaryCard label="警戒以上" count={warnCount} total={enabledRows.length} accent="yellow" />
          <SummaryCard label="厳重警戒以上" count={severeCount} total={enabledRows.length} accent="orange" />
          <SummaryCard label="危険" count={dangerCount} total={enabledRows.length} accent="red" />
        </div>
      )}

      <section>
        <h2 className="mb-3 text-sm font-semibold text-neutral-600">表示有効な端末 ({enabledRows.length})</h2>
        {enabledRows.length === 0 ? (
          <p className="rounded-lg border border-dashed border-neutral-300 bg-white p-10 text-center text-sm text-neutral-500">
            WBGT 表示が有効な端末はまだありません。端末詳細から有効化してください。
          </p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
            <table className="w-full text-sm">
              <thead className="bg-neutral-50 text-left text-neutral-600">
                <tr>
                  <th className="px-4 py-3 font-medium">端末</th>
                  <th className="px-4 py-3 font-medium">設置場所</th>
                  <th className="px-4 py-3 font-medium">参照元</th>
                  <th className="px-4 py-3 font-medium">WBGT</th>
                  <th className="px-4 py-3 font-medium">警戒レベル</th>
                  <th className="px-4 py-3 font-medium">観測時刻</th>
                  <th className="px-4 py-3"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {enabledRows.map((r) => (
                  <tr key={r.player.id}>
                    <td className="px-4 py-3">
                      <div className="font-medium">{r.player.name}</div>
                      <div className="text-xs text-neutral-500">
                        {r.online === 'ONLINE' ? '🟢 ONLINE' : '⚫ OFFLINE'}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-neutral-600">{r.player.location ?? '—'}</td>
                    <td className="px-4 py-3 text-neutral-700">{r.source}</td>
                    <td className="px-4 py-3 font-mono">
                      {r.wbgtC !== null ? `${r.wbgtC.toFixed(1)} ℃` : <span className="text-neutral-400">—</span>}
                    </td>
                    <td className="px-4 py-3">
                      {r.level !== null ? (
                        <span className={`rounded px-2 py-0.5 text-xs font-medium ${LEVEL_BADGE[r.level]}`}>
                          {LEVEL_LABEL[r.level]}
                        </span>
                      ) : (
                        <span className="text-neutral-400">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-neutral-500">
                      {r.measuredAt
                        ? r.measuredAt.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })
                        : '—'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link href={`/admin/players/${r.player.id}`} className="text-brand-700 hover:underline">
                        設定
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {disabledRows.length > 0 && (
        <section>
          <h2 className="mb-3 text-sm font-semibold text-neutral-600">
            表示無効 ({disabledRows.length})
          </h2>
          <div className="rounded-lg border border-neutral-200 bg-white p-4 text-sm text-neutral-600">
            <ul className="space-y-1">
              {disabledRows.map((r) => (
                <li key={r.player.id} className="flex items-center justify-between">
                  <span>
                    {r.player.name}
                    {r.player.location ? (
                      <span className="ml-2 text-xs text-neutral-400">{r.player.location}</span>
                    ) : null}
                  </span>
                  <Link
                    href={`/admin/players/${r.player.id}`}
                    className="text-xs text-brand-700 hover:underline"
                  >
                    有効化する
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}
    </div>
  );
}

function SummaryCard({
  label,
  count,
  total,
  accent,
}: {
  label: string;
  count: number;
  total: number;
  accent: 'yellow' | 'orange' | 'red';
}) {
  const colors: Record<typeof accent, string> = {
    yellow: 'border-yellow-300 bg-yellow-50 text-yellow-900',
    orange: 'border-orange-300 bg-orange-50 text-orange-900',
    red: 'border-red-300 bg-red-50 text-red-900',
  };
  return (
    <div className={`rounded-lg border p-4 ${colors[accent]}`}>
      <div className="text-xs">{label}</div>
      <div className="mt-1 text-2xl font-bold">
        {count}
        <span className="ml-1 text-sm font-normal opacity-70">/ {total}</span>
      </div>
    </div>
  );
}
