import { notFound } from 'next/navigation';
import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { requireAdmin, isLocalAdmin, isEditor } from '@/lib/auth';
import { listAssignableAdmins } from '@/lib/admin-scope';
import { deletePlaylist, assignPlaylistOwner } from '../actions';
import { loadPlaylistEditorData } from '../load-editor-data';
import { PlaylistEditor } from './editor';
import { SubmitButton } from '@/components/submit-button';
import { restrictedFor } from '@/lib/facility-restriction';

export default async function PlaylistDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requireAdmin();
  // 店舗管理者 (EDITOR) のプレイリスト編集は端末詳細ページに埋め込んだエディタで行う
  if (isEditor(user)) notFound();
  const { id } = await params;
  const playlist = await prisma.playlist.findUnique({ where: { id } });
  if (!playlist) notFound();
  // ローカル管理者は自分が作成したプレイリストにしかアクセス不可
  if (isLocalAdmin(user) && playlist.createdById !== user.id) notFound();
  const local = isLocalAdmin(user);
  const assignableAdmins = local ? [] : await listAssignableAdmins();

  const { initialItems, availableAssets } = await loadPlaylistEditorData(id);

  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin/playlists" className="text-sm text-neutral-600 hover:underline">
          ← プレイリスト一覧
        </Link>
        <h1 className="mt-2 text-2xl font-bold">{playlist.name}</h1>
      </div>

      <PlaylistEditor
        playlistId={playlist.id}
        initialItems={initialItems}
        availableAssets={availableAssets}
        restricted={await restrictedFor(user, playlist.id)}
      />

      {!local && (
        <section className="rounded-lg border border-neutral-200 bg-white p-5">
          <h2 className="text-base font-semibold">担当者</h2>
          <p className="mt-1 text-sm text-neutral-600">
            ローカル管理者を割り当てると、その人の管理画面でこのプレイリストが表示されます。
          </p>
          <form
            action={assignPlaylistOwner.bind(null, playlist.id)}
            className="mt-3 flex items-center gap-3"
          >
            <select
              name="ownerId"
              key={`owner-${playlist.createdById}`}
              defaultValue={playlist.createdById}
              className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
            >
              {assignableAdmins.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.email} ({a.role === 'ADMIN' ? 'グローバル' : 'ローカル'})
                </option>
              ))}
            </select>
            <SubmitButton pendingText="更新中…">更新</SubmitButton>
          </form>
        </section>
      )}

      {!local && (
        <section className="rounded-lg border border-brand-200 bg-brand-50 p-5">
          <h2 className="text-base font-semibold text-brand-900">プレイリストを削除</h2>
          <p className="mt-1 text-sm text-brand-800">
            割り当てている端末からは未割当に戻ります。
          </p>
          <form action={deletePlaylist.bind(null, playlist.id)} className="mt-3">
            <SubmitButton variant="danger" pendingText="削除中…">削除する</SubmitButton>
          </form>
        </section>
      )}
    </div>
  );
}
