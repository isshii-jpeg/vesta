import type { MediaType, AdStatus } from '@prisma/client';

// ── Path セグメント表現 ────────────────────────────────────────
// URL ?path=house/f:abc/f:def のような形式。各セグメントは下記のいずれか。
// 'house'             → 管理者素材ルート
// 'f:<folderId>'      → 実フォルダ
// 'uncategorized'     → 未分類 (folderId=null の管理者素材)
// 'u:<userId|none>'   → 未分類の中の「アップロードした人」別の仮想フォルダ (グローバル管理者のみ)
// 'advertiser'        → 広告主入稿ルート
// 'org:<orgId>'       → 1広告主組織の入稿
export type Segment =
  | { kind: 'house' }
  | { kind: 'folder'; folderId: string }
  | { kind: 'uncategorized' }
  | { kind: 'owner'; ownerId: string }
  | { kind: 'advertiser' }
  | { kind: 'org'; orgId: string };

export type ViewMode = 'icon' | 'list' | 'column';

// アセットの並び順。フォルダは常に名前順。
export const SORT_KEYS = ['name', 'created', 'updated', 'duration'] as const;
export type SortKey = (typeof SORT_KEYS)[number];
export type AssetSort = { key: SortKey; dir: 'asc' | 'desc' };
export const DEFAULT_ASSET_SORT: AssetSort = { key: 'name', dir: 'asc' };
// 並び順は URL ではなく cookie に持つ (フォルダを移動しても保たれるように)
export const ASSET_SORT_COOKIE = 'matchup.admin.assets.sort';

export function parseAssetSort(raw: string | undefined): AssetSort {
  const [key, dir] = (raw ?? '').split(':');
  if (!(SORT_KEYS as readonly string[]).includes(key ?? '')) return DEFAULT_ASSET_SORT;
  return { key: key as SortKey, dir: dir === 'desc' ? 'desc' : 'asc' };
}

// UI に渡す軽量データ
export type FolderTreeNode = {
  segment: Segment;
  pathKey: string; // 自身までの path セグメント文字列 (Link href に使う)
  label: string;
  // virtual = DB 上の本物のフォルダではない (rename/delete 不可)
  isVirtual: boolean;
  childFolderCount: number;
  adCount: number;
  children: FolderTreeNode[];
};

export type AssetCard = {
  id: string;
  title: string;
  orgId: string;
  orgName: string;
  isHouse: boolean;
  mediaType: MediaType;
  durationSec: number;
  status: AdStatus;
  signedUrl: string | null;
  createdAt: Date;
  updatedAt: Date;
  folderId: string | null;
  playlistCount: number;
  // 元素材の幅・高さ (px)。分からなければ null
  widthPx: number | null;
  heightPx: number | null;
  // 担当ローカル管理者の id (グローバル管理者用 UI で割当変更可)。null = 未割当。
  createdById: string | null;
  // アップロードした人 (= 担当) の表示名。スコープ付き表示 (ローカル/店舗管理者) では null。
  ownerLabel: string | null;
};

export type ColumnEntry =
  | { kind: 'folder'; node: FolderTreeNode; isActive: boolean }
  | { kind: 'asset'; asset: AssetCard };

export type Column = {
  parentPathKey: string; // この列の親 (= 列の中身は parent の children)
  parentLabel: string;
  entries: ColumnEntry[];
};
