// ローカル管理者専用のダッシュボード。
// クイック公開カード + 直近の公開リストの 2 セクション。
//
// per-device 自動プレイリストモデル:
// - 「直近の公開」= ローカル管理者が createdById で作った Ad の中で
//   現在何らかのプレイリストに残っているもの。各 Ad について「どの端末に
//   配信中か」を PlaylistItem → Playlist → Player.assignedPlaylistId で逆引き。
// - 「公開停止」は Ad を全プレイリストから外して Ad ごと削除する。

import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { type AuthedUser, isEditor } from '@/lib/auth';
import { deriveStatus } from '@/lib/player-status';
import { QuickPublishCard, type QuickPublishDevice } from './quick-publish';
import { UnpublishButton } from './unpublish-button';
import { EmergencyCard } from './emergency-card';
import { isUserRestricted } from '@/lib/facility-restriction';
import { getSetting } from '@/lib/app-settings';
import { describeDayparts, dateToJstYmd } from '@/lib/dayparts';
import { listActiveEmergencies } from '@/lib/admin-ops/emergency-core';

const RECENT_LIMIT = 10;

export async function LocalAdminDashboard({ user }: { user: AuthedUser }) {
  // 担当端末:
  // - LOCAL_ADMIN: 自分が createdBy で作った Player
  // - EDITOR (店舗管理者): EditorPlayer で割り当てられた Player
  const isEd = isEditor(user);
  const devicesRaw = await prisma.player.findMany({
    where: isEd
      ? { editorAssignments: { some: { editorUserId: user.id } } }
      : { createdById: user.id },
    select: {
      id: true,
      name: true,
      location: true,
      area: true,
      lastSeenAt: true,
      assignedPlaylistId: true,
    },
    orderBy: [{ area: 'asc' }, { location: 'asc' }, { name: 'asc' }],
  });
  const devices: QuickPublishDevice[] = devicesRaw.map((d) => ({
    id: d.id,
    name: d.name,
    location: d.location,
    area: d.area,
    online: deriveStatus(d.lastSeenAt) === 'ONLINE',
  }));

  // EDITOR の公開は親 LOCAL_ADMIN のプレイリストに積み上がる。
  // 「直近の公開」逆引きには自分のプレイリストに加えて親のプレイリストも考慮する。
  const playlistOwnerIds = [user.id];
  if (isEd && user.parentAdminId) playlistOwnerIds.push(user.parentAdminId);
  const adminPlaylists = await prisma.playlist.findMany({
    where: { createdById: { in: playlistOwnerIds } },
    select: { id: true },
  });
  const adminPlaylistIds = adminPlaylists.map((p) => p.id);

  // 自分の Ad の中で何らかのプレイリストアイテムとして残っているもの (最新順)
  const recentAds = await prisma.ad.findMany({
    where: { createdById: user.id, playlistItems: { some: {} } },
    include: {
      playlistItems: {
        where: { playlistId: { in: adminPlaylistIds } },
        select: { playlistId: true },
      },
    },
    orderBy: { createdAt: 'desc' },
    take: RECENT_LIMIT,
  });

  // Ad → 配信中の端末名リスト を作るための逆引きテーブル
  // playlistId → 端末名 のマップ
  const attachedDevicesByPlaylist = new Map<string, { id: string; name: string }[]>();
  for (const d of devicesRaw) {
    if (!d.assignedPlaylistId) continue;
    const arr = attachedDevicesByPlaylist.get(d.assignedPlaylistId) ?? [];
    arr.push({ id: d.id, name: d.name });
    attachedDevicesByPlaylist.set(d.assignedPlaylistId, arr);
  }

  const recentEntries = recentAds.map((ad) => {
    const playlistIds = new Set(ad.playlistItems.map((pi) => pi.playlistId));
    const targetDevices = Array.from(playlistIds).flatMap(
      (pid) => attachedDevicesByPlaylist.get(pid) ?? [],
    );
    // 重複端末 (1端末が複数プレイリストにいる病的なケース) は id でユニーク化
    const uniq = new Map<string, { id: string; name: string }>();
    for (const d of targetDevices) uniq.set(d.id, d);
    return {
      id: ad.id,
      title: ad.title,
      mediaType: ad.mediaType,
      createdAt: ad.createdAt,
      targetDevices: Array.from(uniq.values()),
    };
  });

  // ── 制限モードの施設 ──
  const restricted = await isUserRestricted(user);
  const daypartRanges = restricted ? describeDayparts(await getSetting('dayparts')) : undefined;
  const now = new Date();
  // 掲載終了の 3 日前からお知らせする (終わったものは出さない)
  const endingSoon = restricted
    ? await prisma.playlistItem.findMany({
        where: {
          playlistId: { in: adminPlaylistIds },
          endAt: { gt: now, lte: new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000) },
        },
        select: { id: true, endAt: true, endNoticeSentAt: true, ad: { select: { title: true } } },
        orderBy: { endAt: 'asc' },
        take: 20,
      })
    : [];
  // 初めてお知らせした時刻を残す (いつ知らせたかを後から確かめられるように)
  const firstShown = endingSoon.filter((i) => !i.endNoticeSentAt).map((i) => i.id);
  if (firstShown.length > 0) {
    await prisma.playlistItem.updateMany({ where: { id: { in: firstShown } }, data: { endNoticeSentAt: now } });
  }
  const showEmergency = restricted && user.role === 'LOCAL_ADMIN';
  const emergencies = showEmergency ? await listActiveEmergencies(user, now) : [];

  const totalLiveAds = recentEntries.length;
  const totalAttachedDevices = new Set(
    recentEntries.flatMap((e) => e.targetDevices.map((d) => d.id)),
  ).size;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold">ダッシュボード</h1>
        <p className="mt-1 text-sm text-neutral-600">
          動画 / 画像をアップロードして、選択した端末に即座に公開できます。
          公開先は端末ごとに独立して管理されるので、A だけに出す/A&B に出す が混在しても安全です。
        </p>
      </div>

      {endingSoon.length > 0 && (
        <section className="rounded-xl border border-amber-300 bg-amber-50 p-5 text-sm text-amber-900">
          <h2 className="font-semibold">まもなく掲載が終わる内容があります</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {endingSoon.map((i) => (
              <li key={i.id}>
                「{i.ad.title}」 — {dateToJstYmd(i.endAt, true)} で終わります
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs">続けて流すときは、端末のプレイリストで掲載を終える日を変えてください。</p>
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        {/* 左 2/3: クイック公開 */}
        <div className="lg:col-span-2">
          <QuickPublishCard devices={devices} restricted={restricted} daypartRanges={daypartRanges} />
        </div>

        {/* 右 1/3: ステータス */}
        <aside className="space-y-4">
          <section className="rounded-xl border border-neutral-200 bg-white p-5">
            <h3 className="text-sm font-semibold">あなたの状況</h3>
            <dl className="mt-3 space-y-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-neutral-600">担当端末</dt>
                <dd className="font-mono">
                  {devices.filter((d) => d.online).length} / {devices.length}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-neutral-600">公開中の素材</dt>
                <dd className="font-mono">{totalLiveAds}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-neutral-600">配信中の端末</dt>
                <dd className="font-mono">{totalAttachedDevices}</dd>
              </div>
            </dl>
            <div className="mt-3 border-t border-neutral-100 pt-3 text-xs text-neutral-500">
              <Link href="/admin/players" className="hover:underline">
                {isEd ? '端末の詳細 (プレイリスト編集) →' : '端末一覧 →'}
              </Link>
              {!isEd && (
                <>
                  <span className="mx-2">·</span>
                  <Link href="/admin/playlists" className="hover:underline">
                    プレイリスト →
                  </Link>
                </>
              )}
            </div>
          </section>
        </aside>
      </div>

      {showEmergency && devices.length > 0 && (
        <EmergencyCard
          devices={devices.map((d) => ({ id: d.id, name: d.name, location: d.location }))}
          active={emergencies.map((e) => ({
            id: e.id,
            message: e.message,
            playerCount: e.playerIds.length,
            endsAtLabel: e.endsAt.toLocaleTimeString('ja-JP', {
              timeZone: 'Asia/Tokyo',
              hour: '2-digit',
              minute: '2-digit',
            }),
          }))}
        />
      )}

      {/* 直近の公開 */}
      <section className="rounded-xl border border-neutral-200 bg-white p-6">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">直近の公開</h2>
          <span className="text-xs text-neutral-500">
            素材ごとに配信先端末を表示します
          </span>
        </div>
        {recentEntries.length === 0 ? (
          <p className="mt-6 rounded-md border border-dashed border-neutral-300 p-8 text-center text-sm text-neutral-500">
            まだ公開した素材はありません
          </p>
        ) : (
          <ul className="mt-4 divide-y divide-neutral-100">
            {recentEntries.map((it) => (
              <li
                key={it.id}
                className="flex flex-col gap-2 py-3 text-sm sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="text-xl">
                    {it.mediaType === 'VIDEO' ? '🎬' : '🖼️'}
                  </span>
                  <div className="min-w-0">
                    <div className="truncate font-medium">{it.title}</div>
                    <div className="text-xs text-neutral-500">
                      {new Date(it.createdAt).toLocaleString('ja-JP', {
                        timeZone: 'Asia/Tokyo',
                      })}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-3 sm:flex-shrink-0">
                  <div className="text-xs">
                    {it.targetDevices.length === 0 ? (
                      <span className="text-neutral-400">どの端末にも配信されていません</span>
                    ) : (
                      <>
                        <span className="font-medium text-neutral-700">
                          {it.targetDevices.length} 台
                        </span>
                        <span className="ml-1 text-neutral-500">
                          ({it.targetDevices
                            .slice(0, 3)
                            .map((d) => d.name)
                            .join(', ')}
                          {it.targetDevices.length > 3 && ` 他 ${it.targetDevices.length - 3}`})
                        </span>
                      </>
                    )}
                  </div>
                  <UnpublishButton adId={it.id} title={it.title} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
