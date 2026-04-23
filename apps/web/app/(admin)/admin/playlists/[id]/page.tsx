import { notFound } from 'next/navigation';
import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import {
  addPlaylistItem,
  removePlaylistItem,
  movePlaylistItem,
  deletePlaylist,
} from '../actions';

export default async function PlaylistDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const playlist = await prisma.playlist.findUnique({
    where: { id },
    include: {
      items: {
        include: { ad: { include: { org: true } } },
        orderBy: { orderIndex: 'asc' },
      },
    },
  });
  if (!playlist) notFound();

  // 入稿可能な広告 = APPROVED かつ playlist にまだ入っていない (重複は許可するなら外してOK)
  const usedAdIds = new Set(playlist.items.map((i) => i.adId));
  const availableAds = await prisma.ad.findMany({
    where: { status: 'APPROVED' },
    include: { org: true },
    orderBy: { createdAt: 'desc' },
  });
  const selectableAds = availableAds.filter((a) => !usedAdIds.has(a.id));

  const totalDuration = playlist.items.reduce(
    (sum, i) => sum + (i.durationOverride ?? i.ad.durationSec),
    0,
  );

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <Link href="/admin/playlists" className="text-sm text-neutral-600 hover:underline">
          ← プレイリスト一覧
        </Link>
        <h1 className="mt-2 text-2xl font-bold">{playlist.name}</h1>
        <p className="mt-1 text-sm text-neutral-600">
          全 {playlist.items.length} 件 / 合計 {totalDuration} 秒
        </p>
      </div>

      <section className="rounded-lg border border-neutral-200 bg-white p-6">
        <h2 className="text-lg font-semibold">再生順</h2>
        {playlist.items.length === 0 ? (
          <p className="mt-3 text-sm text-neutral-500">広告がありません。下から追加してください。</p>
        ) : (
          <ol className="mt-4 space-y-2">
            {playlist.items.map((item, idx) => (
              <li
                key={item.id}
                className="flex items-center gap-3 rounded border border-neutral-200 bg-neutral-50 px-3 py-2"
              >
                <span className="w-6 text-center text-sm font-medium text-neutral-500">{idx + 1}</span>
                <div className="flex-1">
                  <div className="text-sm font-medium">{item.ad.title}</div>
                  <div className="text-xs text-neutral-600">
                    {item.ad.org.name} · {item.ad.mediaType} ·{' '}
                    {item.durationOverride ?? item.ad.durationSec}秒
                    {item.durationOverride && (
                      <span className="ml-1 text-brand-700">(override)</span>
                    )}
                  </div>
                </div>
                <div className="flex gap-1">
                  <form action={movePlaylistItem.bind(null, playlist.id, item.id, 'up')}>
                    <button
                      type="submit"
                      disabled={idx === 0}
                      className="rounded border border-neutral-300 px-2 py-1 text-xs disabled:opacity-30 hover:bg-white"
                    >
                      ↑
                    </button>
                  </form>
                  <form action={movePlaylistItem.bind(null, playlist.id, item.id, 'down')}>
                    <button
                      type="submit"
                      disabled={idx === playlist.items.length - 1}
                      className="rounded border border-neutral-300 px-2 py-1 text-xs disabled:opacity-30 hover:bg-white"
                    >
                      ↓
                    </button>
                  </form>
                  <form action={removePlaylistItem.bind(null, playlist.id, item.id)}>
                    <button
                      type="submit"
                      className="rounded border border-brand-300 px-2 py-1 text-xs text-brand-700 hover:bg-brand-50"
                    >
                      削除
                    </button>
                  </form>
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="rounded-lg border border-neutral-200 bg-white p-6">
        <h2 className="text-lg font-semibold">広告を追加</h2>
        {selectableAds.length === 0 ? (
          <p className="mt-3 text-sm text-neutral-500">
            追加できる広告がありません (APPROVED かつ未追加のもののみ選択可)。
          </p>
        ) : (
          <form
            action={addPlaylistItem.bind(null, playlist.id)}
            className="mt-3 flex flex-wrap items-end gap-3"
          >
            <label className="flex-1 min-w-[260px]">
              <span className="text-xs text-neutral-600">広告</span>
              <select
                name="adId"
                required
                className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
              >
                {selectableAds.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.title} ({a.org.name} · {a.durationSec}秒)
                  </option>
                ))}
              </select>
            </label>
            <label className="w-32">
              <span className="text-xs text-neutral-600">尺override (任意)</span>
              <input
                name="durationOverride"
                type="number"
                min={1}
                max={600}
                placeholder="秒"
                className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
              />
            </label>
            <button
              type="submit"
              className="rounded-md bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700"
            >
              追加
            </button>
          </form>
        )}
      </section>

      <section className="rounded-lg border border-brand-200 bg-brand-50 p-6">
        <h2 className="text-lg font-semibold text-brand-900">プレイリストを削除</h2>
        <p className="mt-1 text-sm text-brand-800">
          割り当てている端末からは未割当に戻ります。
        </p>
        <form action={deletePlaylist.bind(null, playlist.id)} className="mt-3">
          <button
            type="submit"
            className="rounded-md bg-brand-700 px-3 py-2 text-sm font-medium text-white hover:bg-brand-800"
          >
            削除する
          </button>
        </form>
      </section>
    </div>
  );
}
