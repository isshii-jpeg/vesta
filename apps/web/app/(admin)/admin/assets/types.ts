import type { MediaType, AdStatus } from '@prisma/client';

// ── Path セグメント表現 ────────────────────────────────────────
// URL ?path=house/f:abc/f:def のような形式。各セグメントは下記のいずれか。
// 'house'             → 管理者素材ルート
// 'f:<folderId>'      → 実フォルダ
// 'uncategorized'     → 未分類 (folderId=null の管理者素材)
// 'advertiser'        → 広告主入稿ルート
// 'org:<orgId>'       → 1広告主組織の入稿
export type Segment =
  | { kind: 'house' }
  | { kind: 'folder'; folderId: string }
  | { kind: 'uncategorized' }
  | { kind: 'advertiser' }
  | { kind: 'org'; orgId: string };

export type ViewMode = 'icon' | 'list' | 'column';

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
  folderId: string | null;
  playlistCount: number;
  // 担当ローカル管理者の id (グローバル管理者用 UI で割当変更可)。null = 未割当。
  createdById: string | null;
};

export type ColumnEntry =
  | { kind: 'folder'; node: FolderTreeNode; isActive: boolean }
  | { kind: 'asset'; asset: AssetCard };

export type Column = {
  parentPathKey: string; // この列の親 (= 列の中身は parent の children)
  parentLabel: string;
  entries: ColumnEntry[];
};
