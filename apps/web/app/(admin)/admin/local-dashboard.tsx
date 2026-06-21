// ローカル管理者専用のダッシュボード。
// クイック公開カード + 直近の公開リストの 2 セクションだけ。
//
// /admin/page.tsx から requireAdmin() 済みの user を受け取って表示する。

import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import type { AuthedUser } from '@/lib/auth';
import { deriveStatus } from '@/lib/player-status';
import { QuickPublishCard, type QuickPublishDevice } from './quick-publish';
import { UnpublishButton } from './unpublish-button';

export async function LocalAdminDashboard({ user }: { user: AuthedUser }) {
  // 担当端末
  const devicesRaw = await prisma.player.findMany({
    where: { createdById: user.id },
    select: { id: true, name: true, location: true, lastSeenAt: true },
    orderBy: { name: 'asc' },
  });
  const devices: QuickPublishDevice[] = devicesRaw.map((d) => ({
    id: d.id,
    name: d.name,
    location: d.location,
    online: deriveStatus(d.lastSeenAt) === 'ONLINE',
  }));

  // 自動プレイリスト + 最新 10 件のクイック公開
  const autoPlaylist = await prisma.playlist.findFirst({
    where: { createdById: user.id, name: `自動公開: ${user.email}` },
    select: {
      id: true,
      items: {
        orderBy: { orderIndex: 'desc' },
        take: 10,
        include: {
          ad: { select: { id: true, title: true, mediaType: true, createdAt: true } },
        },
      },
      players: { select: { id: true, name: true } },
    },
  });
  const attachedPlayers = autoPlaylist?.players ?? [];

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold">ダッシュボード</h1>
        <p className="mt-1 text-sm text-neutral-600">
          動画 / 画像をアップロードして、選択した端末に即座に公開できます。
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* 左 2/3: クイック公開 */}
        <div className="lg:col-span-2">
          <QuickPublishCard devices={devices} />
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
                <dd className="font-mono">{autoPlaylist?.items.length ?? 0}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-neutral-600">配信中の端末</dt>
                <dd className="font-mono">{attachedPlayers.length}</dd>
              </div>
            </dl>
            <div className="mt-3 border-t border-neutral-100 pt-3 text-xs text-neutral-500">
              <Link href="/admin/players" className="hover:underline">
                端末一覧 →
              </Link>
              <span className="mx-2">·</span>
              <Link href="/admin/playlists" className="hover:underline">
                プレイリスト →
              </Link>
            </div>
          </section>
        </aside>
      </div>

      {/* 直近の公開 */}
      <section className="rounded-xl border border-neutral-200 bg-white p-6">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">直近の公開</h2>
          {attachedPlayers.length > 0 && (
            <span className="text-xs text-neutral-500">
              現在 {attachedPlayers.length} 台に配信中:{' '}
              {attachedPlayers
                .slice(0, 3)
                .map((p) => p.name)
                .join(', ')}
              {attachedPlayers.length > 3 && ` 他 ${attachedPlayers.length - 3} 台`}
            </span>
          )}
        </div>
        {!autoPlaylist || autoPlaylist.items.length === 0 ? (
          <p className="mt-6 rounded-md border border-dashed border-neutral-300 p-8 text-center text-sm text-neutral-500">
            まだ公開した素材はありません
          </p>
        ) : (
          <ul className="mt-4 divide-y divide-neutral-100">
            {autoPlaylist.items.map((it) => (
              <li
                key={it.id}
                className="flex items-center justify-between gap-3 py-3 text-sm"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="text-xl">
                    {it.ad.mediaType === 'VIDEO' ? '🎬' : '🖼️'}
                  </span>
                  <div className="min-w-0">
                    <div className="truncate font-medium">{it.ad.title}</div>
                    <div className="text-xs text-neutral-500">
                      {new Date(it.ad.createdAt).toLocaleString('ja-JP', {
                        timeZone: 'Asia/Tokyo',
                      })}
                    </div>
                  </div>
                </div>
                <UnpublishButton adId={it.ad.id} title={it.ad.title} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
