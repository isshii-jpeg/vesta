import { FramingLink } from './framing-link';
import Link from 'next/link';
import { formatDuration, LONG_VIDEO_MIN_SEC } from '@/lib/media-limits';
import { STATUS_LABEL, STATUS_COLOR } from '@/lib/ads';
import type { AssetCard, FolderTreeNode } from './types';
import { MoveMenu, type MoveTarget } from './move-menu';
import { PlaylistAddMenu, type PlaylistOption } from './playlist-add-menu';
import { FolderActionsMenu } from './folder-menu';
import { OwnerMenu, type OwnerOption } from './owner-menu';
import { deleteAsset } from './actions';

export function ListView({
  subFolders,
  assets,
  moveTargets,
  playlists,
  ownerOptions,
  canManageOwners,
  emptyText = 'このフォルダは空です。',
}: {
  subFolders: FolderTreeNode[];
  assets: AssetCard[];
  moveTargets: MoveTarget[];
  playlists: PlaylistOption[];
  // グローバル管理者のみ true、ローカル管理者は false → 担当変更/削除ボタンは非表示
  canManageOwners: boolean;
  ownerOptions: OwnerOption[];
  emptyText?: string;
}) {
  if (subFolders.length === 0 && assets.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-neutral-300 bg-white p-10 text-center text-sm text-neutral-500">
        {emptyText}
      </p>
    );
  }

  return (
    <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
      <table className="w-full min-w-[46rem] text-sm">
        <thead className="border-b border-neutral-200 bg-neutral-50 text-xs uppercase tracking-wide text-neutral-500">
          <tr>
            <th className="w-12 px-3 py-2 text-left"></th>
            <th className="px-3 py-2 text-left">名前</th>
            <th className="px-3 py-2 text-left">種別</th>
            <th className="px-3 py-2 text-right">秒数</th>
            <th className="px-3 py-2 text-left">出所</th>
            <th className="px-3 py-2 text-right">使用</th>
            <th className="px-3 py-2 text-left">作成</th>
            <th className="px-3 py-2 text-left">変更</th>
            <th className="px-3 py-2 text-right">操作</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-100">
          {subFolders.map((f) => (
            <tr key={f.pathKey} className="hover:bg-neutral-50">
              <td className="px-3 py-2 text-center text-lg">
                {f.isVirtual ? '📂' : '📁'}
              </td>
              <td className="px-3 py-2">
                <Link
                  href={`/admin/assets?path=${encodeURIComponent(f.pathKey)}`}
                  className="font-medium hover:text-brand-700"
                >
                  {f.label}
                </Link>
              </td>
              <td className="px-3 py-2 text-xs text-neutral-500">フォルダ</td>
              <td className="px-3 py-2 text-right text-xs text-neutral-500">—</td>
              <td className="px-3 py-2 text-xs text-neutral-500">—</td>
              <td className="px-3 py-2 text-right text-xs text-neutral-500">
                {f.childFolderCount > 0 && `${f.childFolderCount}F · `}
                {f.adCount}件
              </td>
              <td className="px-3 py-2 text-xs text-neutral-500">—</td>
              <td className="px-3 py-2 text-xs text-neutral-500">—</td>
              <td className="px-3 py-2 text-right">
                {!f.isVirtual && f.segment.kind === 'folder' && (
                  <FolderActionsMenu
                    folderId={f.segment.folderId}
                    currentName={f.label}
                    canDelete={f.childFolderCount === 0 && f.adCount === 0}
                  />
                )}
              </td>
            </tr>
          ))}
          {assets.map((a) => (
            <tr key={a.id} className="hover:bg-neutral-50">
              <td className="px-3 py-2">
                <div className="h-10 w-16 overflow-hidden rounded bg-neutral-100">
                  {a.signedUrl ? (
                    a.mediaType === 'VIDEO' ? (
                      <video
                        src={a.signedUrl}
                        muted
                        preload="metadata"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={a.signedUrl}
                        alt={a.title}
                        className="h-full w-full object-cover"
                      />
                    )
                  ) : (
                    <div className="flex h-full items-center justify-center text-[9px] text-neutral-500">
                      no preview
                    </div>
                  )}
                </div>
              </td>
              <td className="px-3 py-2">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{a.title}</span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] ${STATUS_COLOR[a.status]}`}
                  >
                    {STATUS_LABEL[a.status]}
                  </span>
                </div>
              </td>
              <td className="px-3 py-2 text-xs text-neutral-600">
                {a.mediaType}
                <FramingLink asset={a} className="block text-[10px]" />
              </td>
              <td className="px-3 py-2 text-right text-xs">
                {formatDuration(a.durationSec)}
                {a.mediaType === 'VIDEO' && a.durationSec > LONG_VIDEO_MIN_SEC && (
                  <Link
                    href={`/admin/assets/${a.id}/breaks`}
                    className="ml-1 block text-[10px] text-brand-700 hover:underline"
                  >
                    CM 位置 ›
                  </Link>
                )}
              </td>
              <td className="px-3 py-2">
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                    a.isHouse ? 'bg-brand-100 text-brand-800' : 'bg-neutral-100 text-neutral-700'
                  }`}
                >
                  {a.isHouse ? (a.ownerLabel ?? '管理者') : a.orgName}
                </span>
              </td>
              <td className="px-3 py-2 text-right text-xs text-neutral-600">
                {a.playlistCount}
              </td>
              <td className="px-3 py-2 text-xs text-neutral-600">
                {a.createdAt.toLocaleDateString('ja-JP')}
              </td>
              <td className="px-3 py-2 text-xs text-neutral-600">
                {a.updatedAt.toLocaleDateString('ja-JP')}
              </td>
              <td className="px-3 py-2 text-right">
                <div className="flex items-center justify-end gap-1">
                  {a.status === 'APPROVED' && (
                    <PlaylistAddMenu adId={a.id} playlists={playlists} variant="compact" />
                  )}
                  {a.isHouse && (
                    <MoveMenu
                      adId={a.id}
                      currentFolderId={a.folderId}
                      targets={moveTargets}
                    />
                  )}
                  {a.isHouse && canManageOwners && (
                    <OwnerMenu
                      adId={a.id}
                      currentOwnerId={a.createdById}
                      candidates={ownerOptions}
                    />
                  )}
                  {a.isHouse && canManageOwners && (
                    <form action={deleteAsset.bind(null, a.id)}>
                      <button
                        type="submit"
                        className="rounded p-1 text-neutral-400 hover:bg-brand-50 hover:text-brand-700"
                        title="削除"
                      >
                        ✕
                      </button>
                    </form>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
