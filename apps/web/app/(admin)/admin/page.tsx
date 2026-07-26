import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { requireAdmin, adminScopeWhere, isLocalAdmin, isEditor } from '@/lib/auth';
import { deriveStatus, formatLastSeen } from '@/lib/player-status';
import { parseSchedule, isWithinSchedule } from '@/lib/schedule';
import {
  PREFECTURE_TO_PREF_CDS,
  parseWbgtConfig,
  levelFromC,
} from '@/lib/wbgt';
import { AutoRefresh } from '@/components/auto-refresh';
import { LocalAdminDashboard } from './local-dashboard';
import { DailyReportToggle } from './daily-report-toggle';
import { describePlaylistChange } from '@/lib/playlist-audit';
import { isEmailConfigured } from '@/lib/email';

export const dynamic = 'force-dynamic';

export default async function AdminDashboardPage() {
  const user = await requireAdmin();
  // ローカル管理者と店舗管理者には同じクイック公開ダッシュボードを出す (端末スコープが違うだけ)
  if (isLocalAdmin(user) || isEditor(user)) {
    return <LocalAdminDashboard user={user} />;
  }
  const scope = adminScopeWhere(user);
  const isLocal = false;

  // 過去 24 時間 / 7 日 (スライディングウィンドウ)
  const now = new Date();
  const day1 = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const day7 = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

  // 端末一覧 (online / 稼働中 / WBGT 集計)
  const players = await prisma.player.findMany({
    where: scope,
    select: {
      id: true,
      name: true,
      lastSeenAt: true,
      activeScheduleJson: true,
      wbgtConfigJson: true,
      lastError: true,
    },
  });
  const onlineCount = players.filter((p) => deriveStatus(p.lastSeenAt) === 'ONLINE').length;
  const awakeCount = players.filter((p) =>
    isWithinSchedule(parseSchedule(p.activeScheduleJson)),
  ).length;

  // WBGT 警戒度集計
  const cutoff = new Date(now.getTime() - 3 * 60 * 60 * 1000);
  const wbgtSamples = await prisma.wbgtSample.findMany({
    where: { measuredAt: { gte: cutoff } },
    select: { prefCd: true, wbgtC: true, wbgtNo: true },
  });
  let wbgtAlertCount = 0;
  let wbgtDangerCount = 0;
  for (const p of players) {
    const cfg = parseWbgtConfig(p.wbgtConfigJson);
    if (!cfg.enabled || !cfg.prefecture) continue;
    const prefCds = new Set(PREFECTURE_TO_PREF_CDS[cfg.prefecture]);
    const matching = wbgtSamples.filter((s) =>
      cfg.spotCode ? s.wbgtNo === cfg.spotCode : prefCds.has(s.prefCd),
    );
    if (matching.length === 0) continue;
    const maxC = Math.max(...matching.map((s) => s.wbgtC));
    const lv = levelFromC(maxC);
    if (lv >= 3) wbgtAlertCount++;
    if (lv === 5) wbgtDangerCount++;
  }

  // 再生ログ集計 (ローカル管理者は自分の端末のみ)
  const playerIdScope = isLocal ? { playerId: { in: players.map((p) => p.id) } } : {};
  const [plays24h, plays7d, pendingAds, advertiserCount] = await Promise.all([
    prisma.playLog.count({ where: { ...playerIdScope, playedAt: { gte: day1 } } }),
    prisma.playLog.count({ where: { ...playerIdScope, playedAt: { gte: day7 } } }),
    isLocal ? Promise.resolve(0) : prisma.ad.count({ where: { status: 'PENDING' } }),
    isLocal
      ? Promise.resolve(0)
      : prisma.organization.count({ where: { type: 'ADVERTISER' } }),
  ]);

  // 直近 24h で再生回数が多い広告 TOP 5
  const topAds = await prisma.playLog.groupBy({
    by: ['adId'],
    where: { ...playerIdScope, playedAt: { gte: day1 } },
    _count: { adId: true },
    orderBy: { _count: { adId: 'desc' } },
    take: 5,
  });
  const topAdRows =
    topAds.length > 0
      ? await prisma.ad.findMany({
          where: { id: { in: topAds.map((t) => t.adId) } },
          select: { id: true, title: true, mediaType: true },
        })
      : [];
  const topAdMap = new Map(topAdRows.map((a) => [a.id, a]));

  // 直近のリモートコマンド (5 件)
  const recentCommands = await prisma.playerCommand.findMany({
    where: isLocal ? { player: { createdById: user.id } } : {},
    include: { player: { select: { id: true, name: true } } },
    orderBy: { issuedAt: 'desc' },
    take: 5,
  });

  // lastError が入ってる端末
  const errorPlayers = players.filter((p) => p.lastError).slice(0, 5);

  // 直近スクショ
  const recentScreenshots = await prisma.player.findMany({
    where: { ...scope, lastScreenshotAt: { not: null } },
    select: { id: true, name: true, lastScreenshotAt: true },
    orderBy: { lastScreenshotAt: 'desc' },
    take: 6,
  });

  // プレイリスト更新フィード + 日次レポート設定 (グローバル管理者のみ)
  const [recentPlaylistChanges, selfSettings] = await Promise.all([
    prisma.auditLog.findMany({
      where: { action: 'PLAYLIST_ITEM_CHANGED' },
      orderBy: { occurredAt: 'desc' },
      take: 12,
      select: { id: true, occurredAt: true, userId: true, userEmail: true, metaJson: true },
    }),
    prisma.user.findUnique({
      where: { id: user.id },
      select: { dailyReportEnabled: true },
    }),
  ]);
  // 変更者が店舗管理者 (EDITOR) かどうかをまとめて解決
  const changeUserIds = [
    ...new Set(recentPlaylistChanges.map((c) => c.userId).filter((v): v is string => !!v)),
  ];
  const changeUserRoles = new Map(
    (
      await prisma.user.findMany({
        where: { id: { in: changeUserIds } },
        select: { id: true, role: true },
      })
    ).map((u) => [u.id, u.role]),
  );
  const playlistFeed = recentPlaylistChanges.map((c) => {
    const meta = (c.metaJson ?? {}) as Record<string, unknown>;
    return {
      id: c.id,
      at: c.occurredAt,
      by: c.userEmail ?? 'システム',
      isStore: c.userId ? changeUserRoles.get(c.userId) === 'EDITOR' : false,
      summary: describePlaylistChange({
        op: meta.op as string | undefined,
        adTitle: meta.adTitle as string | undefined,
        playlistName: meta.playlistName as string | undefined,
        deviceNames: meta.deviceNames as string[] | undefined,
      }),
    };
  });

  return (
    <div className="space-y-8">
      <AutoRefresh intervalMs={30_000} />
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">ダッシュボード</h1>
          <p className="mt-1 text-xs text-neutral-500">
            30秒ごとに自動更新 ·{' '}
            {isLocal
              ? 'ローカル管理者: あなたが作成した端末/プレイリスト/アセットのみ'
              : 'グローバル管理者: 全データ'}
          </p>
        </div>
      </div>

      {/* サマリタイル */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile
          href="/admin/players"
          label="端末"
          value={`${onlineCount} / ${players.length}`}
          hint={`オンライン · うち稼働時間内 ${awakeCount}`}
        />
        <StatTile
          href="/admin/players"
          label="24h 再生回数"
          value={plays24h.toLocaleString('ja-JP')}
          hint={`7日合計 ${plays7d.toLocaleString('ja-JP')}`}
        />
        <StatTile
          href="/admin/wbgt"
          label="WBGT 警戒以上"
          value={`${wbgtAlertCount}`}
          hint={wbgtDangerCount > 0 ? `危険 ${wbgtDangerCount} 件含む` : '警戒/厳重警戒/危険'}
          accent={wbgtDangerCount > 0 ? 'red' : wbgtAlertCount > 0 ? 'orange' : undefined}
        />
        {!isLocal ? (
          <StatTile
            href="/admin/ads"
            label="広告審査待ち"
            value={`${pendingAds}`}
            hint={`広告主 ${advertiserCount} 組織`}
            accent={pendingAds > 0 ? 'orange' : undefined}
          />
        ) : (
          <StatTile
            href="/admin/playlists"
            label="操作履歴"
            value={`${recentCommands.length}`}
            hint="直近のリモートコマンド"
          />
        )}
      </div>

      {/* 店舗の更新フィード + 日次レポート設定 */}
      <div className="grid gap-6 lg:grid-cols-3">
        <section className="rounded-lg border border-neutral-200 bg-white p-6 lg:col-span-2">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold">店舗の更新</h2>
            <span className="text-xs text-neutral-500">プレイリストの追加・削除・並べ替え</span>
          </div>
          {playlistFeed.length === 0 ? (
            <p className="mt-4 text-sm text-neutral-500">最近の更新はありません</p>
          ) : (
            <ul className="mt-4 divide-y divide-neutral-100">
              {playlistFeed.map((c) => (
                <li key={c.id} className="flex items-start justify-between gap-3 py-2.5 text-sm">
                  <div className="flex min-w-0 items-start gap-2">
                    {c.isStore && (
                      <span className="mt-0.5 shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                        店舗
                      </span>
                    )}
                    <div className="min-w-0">
                      <div className="truncate">{c.summary}</div>
                      <div className="text-xs text-neutral-500">{c.by}</div>
                    </div>
                  </div>
                  <span className="shrink-0 text-xs text-neutral-400">
                    {formatLastSeen(c.at)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="space-y-4">
          <DailyReportToggle
            initialEnabled={selfSettings?.dailyReportEnabled ?? false}
            emailConfigured={isEmailConfigured()}
          />
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* TOP 広告 */}
        <section className="rounded-lg border border-neutral-200 bg-white p-6">
          <h2 className="text-lg font-semibold">よく再生された広告 (24h)</h2>
          {topAds.length === 0 ? (
            <p className="mt-4 text-sm text-neutral-500">過去 24 時間の再生ログなし</p>
          ) : (
            <ol className="mt-4 space-y-2">
              {topAds.map((t, i) => {
                const ad = topAdMap.get(t.adId);
                return (
                  <li key={t.adId} className="flex items-center justify-between gap-3 text-sm">
                    <div className="flex items-center gap-2 truncate">
                      <span className="w-5 text-right text-neutral-400">{i + 1}.</span>
                      <span className="truncate">{ad?.title ?? '(削除済み)'}</span>
                      {ad?.mediaType === 'VIDEO' && (
                        <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-[10px] text-neutral-600">
                          動画
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-neutral-600">
                      {t._count.adId.toLocaleString('ja-JP')}
                    </span>
                  </li>
                );
              })}
            </ol>
          )}
        </section>

        {/* 端末エラー */}
        <section className="rounded-lg border border-neutral-200 bg-white p-6">
          <h2 className="text-lg font-semibold">直近のエラー</h2>
          {errorPlayers.length === 0 ? (
            <p className="mt-4 text-sm text-emerald-600">エラー報告なし ✓</p>
          ) : (
            <ul className="mt-4 space-y-2">
              {errorPlayers.map((p) => (
                <li key={p.id} className="text-sm">
                  <Link href={`/admin/players/${p.id}`} className="font-medium hover:underline">
                    {p.name}
                  </Link>
                  <div className="mt-0.5 text-xs text-brand-700">{p.lastError}</div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* 直近のリモートコマンド */}
        <section className="rounded-lg border border-neutral-200 bg-white p-6">
          <h2 className="text-lg font-semibold">直近のリモート操作</h2>
          {recentCommands.length === 0 ? (
            <p className="mt-4 text-sm text-neutral-500">操作履歴なし</p>
          ) : (
            <ul className="mt-4 space-y-2 text-sm">
              {recentCommands.map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-2">
                  <div className="truncate">
                    <Link
                      href={`/admin/players/${c.player.id}`}
                      className="font-medium hover:underline"
                    >
                      {c.player.name}
                    </Link>
                    <span className="ml-2 font-mono text-xs text-neutral-500">{c.type}</span>
                  </div>
                  <span
                    className={
                      'rounded px-2 py-0.5 text-xs ' +
                      (c.status === 'DONE'
                        ? 'bg-emerald-100 text-emerald-700'
                        : c.status === 'FAILED'
                          ? 'bg-brand-100 text-brand-700'
                          : c.status === 'EXPIRED'
                            ? 'bg-neutral-200 text-neutral-600'
                            : 'bg-amber-100 text-amber-700')
                    }
                  >
                    {c.status}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* 直近スクリーンショット */}
        <section className="rounded-lg border border-neutral-200 bg-white p-6">
          <h2 className="text-lg font-semibold">画面サムネ</h2>
          {recentScreenshots.length === 0 ? (
            <p className="mt-4 text-sm text-neutral-500">スクリーンショット未取得</p>
          ) : (
            <div className="mt-4 grid grid-cols-3 gap-2">
              {recentScreenshots.map((p) => (
                <Link
                  key={p.id}
                  href={`/admin/players/${p.id}/screen`}
                  className="group block"
                  title={p.name}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`/api/admin/screenshot/${p.id}`}
                    alt=""
                    className="aspect-video w-full rounded border border-neutral-200 bg-neutral-950 object-cover group-hover:border-brand-600"
                  />
                  <div className="mt-1 truncate text-[10px] text-neutral-500">
                    {p.name} · {formatLastSeen(p.lastScreenshotAt)}
                  </div>
                </Link>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function StatTile({
  href,
  label,
  value,
  hint,
  accent,
}: {
  href: string;
  label: string;
  value: string;
  hint?: string;
  accent?: 'red' | 'orange';
}) {
  const accentClass = !accent
    ? 'border-neutral-200 bg-white hover:border-brand-600'
    : accent === 'red'
      ? 'border-red-300 bg-red-50 hover:border-red-500'
      : 'border-orange-300 bg-orange-50 hover:border-orange-500';
  return (
    <Link href={href} className={`rounded-lg border p-5 ${accentClass}`}>
      <div className="text-sm text-neutral-600">{label}</div>
      <div className="mt-1 text-3xl font-bold">{value}</div>
      {hint && <div className="mt-1 text-xs text-neutral-500">{hint}</div>}
    </Link>
  );
}
