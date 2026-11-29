'use client';

import { FramingLink } from './framing-link';
import { useState } from 'react';
import Link from 'next/link';
import { formatDuration, LONG_VIDEO_MIN_SEC } from '@/lib/media-limits';
import { STATUS_COLOR } from '@/lib/ads';
import type { AssetCard, FolderTreeNode } from './types';
import { MoveMenu, type MoveTarget } from './move-menu';
import { PlaylistAddMenu, type PlaylistOption } from './playlist-add-menu';
import { deleteAsset } from './actions';

export type ColumnData = {
  parentPathKey: string;
  parentLabel: string;
  subFolders: FolderTreeNode[];
  assets: AssetCard[];
  // 次の列で開いている (パスに含まれる) ノードの pathKey。表示中の列ではこのノードがハイライトされる
  activeChildPathKey: string | null;
};

export function ColumnView({
  columns,
  moveTargets,
  playlists,
  pathPrefix,
}: {
  columns: ColumnData[];
  moveTargets: MoveTarget[];
  playlists: PlaylistOption[];
  pathPrefix: string; // 'icon|list|column' を変えても path は保持する用
}) {
  // 選択中アセット (右側「詳細」列)。各列ごとに保持しないと、深い列でクリックされた選択が
  // 浅い列遷移で消えてしまうので、最後にクリックされたものだけ持つ
  const [selectedAsset, setSelectedAsset] = useState<AssetCard | null>(null);

  if (columns.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-neutral-300 bg-white p-10 text-center text-sm text-neutral-500">
        フォルダがありません。
      </p>
    );
  }

  return (
    <div className="flex h-[calc(100vh-18rem)] min-h-[24rem] gap-0 overflow-x-auto rounded-lg border border-neutral-200 bg-white">
      {columns.map((col, idx) => (
        <ColumnPane
          key={`${col.parentPathKey}-${idx}`}
          column={col}
          isLast={idx === columns.length - 1}
          selectedAssetId={selectedAsset?.id ?? null}
          onSelectAsset={(a) => setSelectedAsset(a)}
        />
      ))}
      {selectedAsset && (
        <DetailPane
          asset={selectedAsset}
          moveTargets={moveTargets}
          playlists={playlists}
          onClose={() => setSelectedAsset(null)}
        />
      )}
    </div>
  );
}

function ColumnPane({
  column,
  isLast,
  selectedAssetId,
  onSelectAsset,
}: {
  column: ColumnData;
  isLast: boolean;
  selectedAssetId: string | null;
  onSelectAsset: (a: AssetCard) => void;
}) {
  const isEmpty = column.subFolders.length === 0 && column.assets.length === 0;
  return (
    <div className="flex w-56 shrink-0 flex-col border-r border-neutral-200">
      <div className="border-b border-neutral-200 bg-neutral-50 px-3 py-1.5 text-[11px] font-medium uppercase tracking-wide text-neutral-500">
        {column.parentLabel}
      </div>
      <div className="flex-1 overflow-y-auto">
        {isEmpty ? (
          <p className="p-4 text-center text-xs text-neutral-500">
            {isLast ? '空' : '—'}
          </p>
        ) : (
          <ul className="py-1">
            {column.subFolders.map((f) => {
              const active = column.activeChildPathKey === f.pathKey;
              return (
                <li key={f.pathKey}>
                  <Link
                    href={`/admin/assets?path=${encodeURIComponent(f.pathKey)}`}
                    className={
                      'flex items-center gap-2 px-3 py-1.5 text-sm ' +
                      (active
                        ? 'bg-brand-600 text-white'
                        : 'text-neutral-800 hover:bg-neutral-50')
                    }
                  >
                    <span aria-hidden>{f.isVirtual ? '📂' : '📁'}</span>
                    <span className="flex-1 truncate">{f.label}</span>
                    <span className={'text-[10px] ' + (active ? 'text-white/80' : 'text-neutral-400')}>
                      ▸
                    </span>
                  </Link>
                </li>
              );
            })}
            {column.assets.map((a) => {
              const selected = a.id === selectedAssetId;
              return (
                <li key={a.id}>
                  <button
                    type="button"
                    onClick={() => onSelectAsset(a)}
                    className={
                      'flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm ' +
                      (selected
                        ? 'bg-brand-100 text-brand-900'
                        : 'text-neutral-800 hover:bg-neutral-50')
                    }
                  >
                    <span aria-hidden className="text-base">
                      {a.mediaType === 'VIDEO' ? '🎬' : '🖼️'}
                    </span>
                    <span className="flex-1 truncate">{a.title}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

function DetailPane({
  asset,
  moveTargets,
  playlists,
  onClose,
}: {
  asset: AssetCard;
  moveTargets: MoveTarget[];
  playlists: PlaylistOption[];
  onClose: () => void;
}) {
  return (
    <div className="flex w-72 shrink-0 flex-col bg-neutral-50">
      <div className="flex items-center justify-between border-b border-neutral-200 px-3 py-1.5 text-[11px] font-medium uppercase tracking-wide text-neutral-500">
        <span>詳細</span>
        <button
          type="button"
          onClick={onClose}
          className="rounded p-0.5 text-neutral-400 hover:text-neutral-700"
        >
          ✕
        </button>
      </div>
      <div className="overflow-y-auto p-3">
        <div className="aspect-video w-full overflow-hidden rounded bg-neutral-200">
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
        </div>

        <h3 className="mt-3 text-sm font-semibold">{asset.title}</h3>
        <dl className="mt-2 space-y-1 text-xs text-neutral-600">
          <div className="flex justify-between">
            <dt>種別</dt>
            <dd>
              {asset.mediaType} · {formatDuration(asset.durationSec)}
            {asset.mediaType === 'VIDEO' && asset.durationSec > LONG_VIDEO_MIN_SEC && (
              <Link href={`/admin/assets/${asset.id}/breaks`} className="ml-1 text-brand-700 hover:underline">
                CM 位置 ›
              </Link>
            )}
            </dd>
          </div>
          <div className="flex justify-between">
            <dt>画面</dt>
            <dd>
              <FramingLink asset={asset} />
            </dd>
          </div>
          <div className="flex justify-between">
            <dt>出所</dt>
            <dd>
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                  asset.isHouse ? 'bg-brand-100 text-brand-800' : 'bg-neutral-100 text-neutral-700'
                }`}
              >
                {asset.isHouse ? '管理者' : asset.orgName}
              </span>
            </dd>
          </div>
          <div className="flex justify-between">
            <dt>状態</dt>
            <dd>
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] ${STATUS_COLOR[asset.status]}`}
              >
                {asset.status}
              </span>
            </dd>
          </div>
          <div className="flex justify-between">
            <dt>使用中</dt>
            <dd>{asset.playlistCount} プレイリスト</dd>
          </div>
          <div className="flex justify-between">
            <dt>登録</dt>
            <dd>{asset.createdAt.toLocaleDateString('ja-JP')}</dd>
          </div>
        </dl>

        <div className="mt-3 flex flex-wrap items-center gap-1">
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
    </div>
  );
}
