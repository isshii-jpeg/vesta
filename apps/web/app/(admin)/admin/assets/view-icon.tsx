import { FramingLink } from './framing-link';
import Link from 'next/link';
import { formatDuration, LONG_VIDEO_MIN_SEC } from '@/lib/media-limits';
import { STATUS_LABEL, STATUS_COLOR } from '@/lib/ads';
import type { AssetCard, FolderTreeNode } from './types';
import { MoveMenu, type MoveTarget } from './move-menu';
import { PlaylistAddMenu, type PlaylistOption } from './playlist-add-menu';
import { FolderActionsMenu } from './folder-menu';
import { deleteAsset } from './actions';

export function IconView({
  subFolders,
  assets,
  moveTargets,
  playlists,
  emptyText = 'このフォルダは空です。',
}: {
  subFolders: FolderTreeNode[];
  assets: AssetCard[];
  moveTargets: MoveTarget[];
  playlists: PlaylistOption[];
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
    <div className="space-y-4">
      {subFolders.length > 0 && (
        <div>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">
            フォルダ
          </h3>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {subFolders.map((f) => (
              <FolderTile key={f.pathKey} folder={f} />
            ))}
          </div>
        </div>
      )}

      {assets.length > 0 && (
        <div>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">
            アセット
          </h3>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {assets.map((a) => (
              <AssetTile
                key={a.id}
                asset={a}
                moveTargets={moveTargets}
                playlists={playlists}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function FolderTile({ folder }: { folder: FolderTreeNode }) {
  return (
    <div className="group flex items-center gap-2 rounded-lg border border-neutral-200 bg-white p-3 hover:border-brand-300 hover:bg-brand-50/30">
      <Link
        href={`/admin/assets?path=${encodeURIComponent(folder.pathKey)}`}
        className="flex flex-1 items-center gap-2 truncate"
      >
        <span aria-hidden className="text-xl">
          {folder.isVirtual ? '📂' : '📁'}
        </span>
        <span className="flex-1 truncate">
          <span className="block truncate text-sm font-medium">{folder.label}</span>
          <span className="block text-[10px] text-neutral-500">
            {folder.childFolderCount > 0 && `${folder.childFolderCount} フォルダ · `}
            {folder.adCount} 件
          </span>
        </span>
      </Link>
      {!folder.isVirtual && folder.segment.kind === 'folder' && (
        <FolderActionsMenu
          folderId={folder.segment.folderId}
          currentName={folder.label}
          canDelete={folder.childFolderCount === 0 && folder.adCount === 0}
        />
      )}
    </div>
  );
}

function AssetTile({
  asset,
  moveTargets,
  playlists,
}: {
  asset: AssetCard;
  moveTargets: MoveTarget[];
  playlists: PlaylistOption[];
}) {
  return (
    <article className="overflow-hidden rounded-lg border border-neutral-200 bg-white">
      <div className="relative aspect-video bg-neutral-100">
        {asset.signedUrl ? (
          asset.mediaType === 'VIDEO' ? (
            <video
              src={asset.signedUrl}
              controls
              muted
              className="h-full w-full bg-black object-contain"
            />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={asset.signedUrl}
              alt={asset.title}
              className="h-full w-full object-contain"
            />
          )
        ) : (
          <div className="flex h-full items-center justify-center text-xs text-neutral-500">
            プレビュー取得失敗
          </div>
        )}
        <span
          className={`absolute left-2 top-2 rounded px-2 py-0.5 text-[10px] font-medium ${
            asset.isHouse ? 'bg-brand-600 text-white' : 'bg-neutral-700/80 text-white'
          }`}
        >
          {asset.isHouse ? '管理者' : '広告主'}
        </span>
      </div>
      <div className="space-y-2 p-3">
        <div className="flex items-start justify-between gap-2">
          <h3 className="text-sm font-semibold leading-tight">{asset.title}</h3>
          <span
            className={`shrink-0 rounded px-2 py-0.5 text-[10px] ${STATUS_COLOR[asset.status]}`}
          >
            {STATUS_LABEL[asset.status]}
          </span>
        </div>
        <dl className="space-y-0.5 text-[11px] text-neutral-600">
          <div>
            {asset.mediaType} · {formatDuration(asset.durationSec)}
            {asset.mediaType === 'VIDEO' && asset.durationSec > LONG_VIDEO_MIN_SEC && (
              <Link href={`/admin/assets/${asset.id}/breaks`} className="ml-1 text-brand-700 hover:underline">
                CM 位置 ›
              </Link>
            )}
          </div>
          <div>{asset.orgName}</div>
          <div>
            <FramingLink asset={asset} />
          </div>
          <div>
            使用中 {asset.playlistCount} プレイリスト · {asset.createdAt.toLocaleDateString('ja-JP')}
          </div>
        </dl>

        <div className="flex flex-wrap items-center gap-1 pt-1">
          {asset.status === 'APPROVED' && (
            <PlaylistAddMenu adId={asset.id} playlists={playlists} variant="compact" />
          )}
          {asset.isHouse && (
            <MoveMenu
              adId={asset.id}
              currentFolderId={asset.folderId}
              targets={moveTargets}
            />
          )}
          {asset.isHouse && (
            <form action={deleteAsset.bind(null, asset.id)} className="ml-auto">
              <button
                type="submit"
                className="text-[11px] text-neutral-500 hover:text-brand-700"
              >
                削除
              </button>
            </form>
          )}
        </div>
      </div>
    </article>
  );
}
