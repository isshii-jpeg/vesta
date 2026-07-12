// サーバー専用: フォルダツリーの構築と path パースを担当
import 'server-only';
import { prisma } from '@/lib/prisma';
import { createAdminClient } from '@/lib/supabase/admin';
import type { AssetFolder, Ad, Organization } from '@prisma/client';
import type { Segment, FolderTreeNode, AssetCard } from './types';

const SIGNED_URL_TTL_SEC = 60 * 10;

// ── path 文字列 ↔ Segment[] ─────────────────────────────────────

export function encodeSegment(s: Segment): string {
  switch (s.kind) {
    case 'house':
      return 'house';
    case 'folder':
      return `f:${s.folderId}`;
    case 'uncategorized':
      return 'uncategorized';
    case 'advertiser':
      return 'advertiser';
    case 'org':
      return `org:${s.orgId}`;
  }
}

export function parsePath(raw: string | undefined): Segment[] {
  if (!raw) return [];
  return raw
    .split('/')
    .filter(Boolean)
    .map((seg): Segment | null => {
      if (seg === 'house') return { kind: 'house' };
      if (seg === 'uncategorized') return { kind: 'uncategorized' };
      if (seg === 'advertiser') return { kind: 'advertiser' };
      if (seg.startsWith('f:')) return { kind: 'folder', folderId: seg.slice(2) };
      if (seg.startsWith('org:')) return { kind: 'org', orgId: seg.slice(4) };
      return null;
    })
    .filter((s): s is Segment => s !== null);
}

export function pathToString(segments: Segment[]): string {
  return segments.map(encodeSegment).join('/');
}

// ── 集約データの取得 ───────────────────────────────────────────

export type AssetsData = {
  opsOrgId: string | null;
  tree: FolderTreeNode[]; // ルート直下の仮想2ノード (house, advertiser)
  // path の末端まで辿った各ノード (Column 用)。
  // path = [house, f:abc] のとき pathNodes = [houseRoot, folderAbcNode]
  pathNodes: FolderTreeNode[];
  // ノード id -> ad リスト
  adsByNodeKey: Map<string, AssetCard[]>;
};

export async function loadAssetsData(
  rawPath: string | undefined,
  // ローカル管理者のスコープ用。指定された場合は createdById がこの id の Ad に絞る。
  scopedToUserId?: string | null,
  // 店舗管理者 (EDITOR) 向けの絞り込み表示:
  // 広告主入稿ブランチを出さず、自分のファイルが無い共有フォルダも隠す。
  opts: { storeView?: boolean } = {},
): Promise<AssetsData> {
  const storeView = opts.storeView === true;
  const [opsOrg, allFolders, allAds, advertiserOrgs] = await Promise.all([
    prisma.organization.findFirst({ where: { type: 'ADMIN' } }),
    prisma.assetFolder.findMany({ orderBy: { name: 'asc' } }),
    prisma.ad.findMany({
      where: scopedToUserId ? { createdById: scopedToUserId } : undefined,
      include: { org: true, playlistItems: { select: { playlistId: true } } },
      orderBy: { createdAt: 'desc' },
    }),
    storeView
      ? Promise.resolve([])
      : prisma.organization.findMany({
          where: { type: 'ADVERTISER' },
          orderBy: { name: 'asc' },
        }),
  ]);

  const opsOrgId = opsOrg?.id ?? null;

  // 署名URL を一括発行 (1 リクエスト。1 件ずつだと素材数ぶん HTTP 往復が発生して遅い)
  const signed = new Map<string, string | null>();
  if (allAds.length > 0) {
    const supabase = createAdminClient();
    const paths = Array.from(new Set(allAds.map((a) => a.mediaUrl)));
    const { data } = await supabase.storage
      .from('ads')
      .createSignedUrls(paths, SIGNED_URL_TTL_SEC);
    const byPath = new Map<string, string | null>();
    for (const row of data ?? []) {
      byPath.set(row.path ?? '', row.error ? null : row.signedUrl);
    }
    for (const a of allAds) {
      signed.set(a.id, byPath.get(a.mediaUrl) ?? null);
    }
  }

  function toCard(ad: (typeof allAds)[number]): AssetCard {
    return {
      id: ad.id,
      title: ad.title,
      orgId: ad.orgId,
      orgName: ad.org.name,
      isHouse: opsOrgId !== null && ad.orgId === opsOrgId,
      mediaType: ad.mediaType,
      durationSec: ad.durationSec,
      status: ad.status,
      signedUrl: signed.get(ad.id) ?? null,
      createdAt: ad.createdAt,
      folderId: ad.folderId,
      playlistCount: new Set(ad.playlistItems.map((p) => p.playlistId)).size,
      createdById: ad.createdById,
    };
  }

  // 管理者素材: フォルダIDごとに ads をまとめる
  const houseAds = opsOrgId
    ? allAds.filter((a) => a.orgId === opsOrgId).map(toCard)
    : [];
  const adsByFolderId = new Map<string | null, AssetCard[]>();
  for (const a of houseAds) {
    const key = a.folderId ?? null;
    const arr = adsByFolderId.get(key) ?? [];
    arr.push(a);
    adsByFolderId.set(key, arr);
  }
  // タイトルでソート
  for (const arr of adsByFolderId.values()) {
    arr.sort((a, b) => a.title.localeCompare(b.title, 'ja'));
  }

  // 広告主素材: orgId ごと
  const adsByOrgId = new Map<string, AssetCard[]>();
  for (const a of allAds) {
    if (opsOrgId && a.orgId === opsOrgId) continue;
    const card = toCard(a);
    const arr = adsByOrgId.get(a.orgId) ?? [];
    arr.push(card);
    adsByOrgId.set(a.orgId, arr);
  }

  // ── フォルダ階層ツリーを組み立てる ────────────────────────────
  const childrenByParent = new Map<string | null, AssetFolder[]>();
  for (const f of allFolders) {
    const arr = childrenByParent.get(f.parentId) ?? [];
    arr.push(f);
    childrenByParent.set(f.parentId, arr);
  }

  function buildHouseFolderNode(f: AssetFolder, pathPrefix: string): FolderTreeNode {
    const segment: Segment = { kind: 'folder', folderId: f.id };
    const segKey = `${pathPrefix}/${encodeSegment(segment)}`;
    const childFolders = childrenByParent.get(f.id) ?? [];
    const ads = adsByFolderId.get(f.id) ?? [];
    return {
      segment,
      pathKey: segKey,
      label: f.name,
      isVirtual: false,
      childFolderCount: childFolders.length,
      adCount: ads.length,
      children: childFolders.map((c) => buildHouseFolderNode(c, segKey)),
    };
  }

  const houseTopFolders = childrenByParent.get(null) ?? [];
  let houseChildren: FolderTreeNode[] = houseTopFolders.map((f) =>
    buildHouseFolderNode(f, 'house'),
  );
  // 店舗管理者ビュー: 自分のファイルが (子孫含め) 1 つも無い共有フォルダは見せない
  if (storeView) {
    const pruneEmpty = (nodes: FolderTreeNode[]): FolderTreeNode[] =>
      nodes.filter((n) => {
        n.children = pruneEmpty(n.children);
        n.childFolderCount = n.children.filter((c) => !c.isVirtual).length;
        return n.adCount > 0 || n.children.length > 0;
      });
    houseChildren = pruneEmpty(houseChildren);
  }
  // 未分類 仮想フォルダ
  const uncategorizedAds = adsByFolderId.get(null) ?? [];
  houseChildren.push({
    segment: { kind: 'uncategorized' },
    pathKey: 'house/uncategorized',
    label: '未分類',
    isVirtual: true,
    childFolderCount: 0,
    adCount: uncategorizedAds.length,
    children: [],
  });

  const houseNode: FolderTreeNode = {
    segment: { kind: 'house' },
    pathKey: 'house',
    label: storeView ? 'マイアセット' : '管理者素材',
    isVirtual: true,
    childFolderCount: houseChildren.filter((c) => !c.isVirtual).length,
    adCount: houseAds.length,
    children: houseChildren,
  };

  // 広告主素材: 組織を子に持つ
  const advertiserChildren: FolderTreeNode[] = advertiserOrgs.map((o) => ({
    segment: { kind: 'org', orgId: o.id },
    pathKey: `advertiser/org:${o.id}`,
    label: o.name,
    isVirtual: true,
    childFolderCount: 0,
    adCount: adsByOrgId.get(o.id)?.length ?? 0,
    children: [],
  }));
  const advertiserNode: FolderTreeNode = {
    segment: { kind: 'advertiser' },
    pathKey: 'advertiser',
    label: '広告主入稿',
    isVirtual: true,
    childFolderCount: advertiserOrgs.length,
    adCount: advertiserChildren.reduce((s, c) => s + c.adCount, 0),
    children: advertiserChildren,
  };

  // 店舗管理者ビューでは広告主入稿ブランチ自体を出さない
  const tree: FolderTreeNode[] = storeView ? [houseNode] : [houseNode, advertiserNode];

  // ── path を辿って path 上のノード列を作る ─────────────────────
  const segments = parsePath(rawPath);
  const pathNodes: FolderTreeNode[] = [];
  let cursor: FolderTreeNode | null = null;
  for (const seg of segments) {
    const candidates: FolderTreeNode[] = cursor ? cursor.children : tree;
    const found: FolderTreeNode | undefined = candidates.find(
      (n) => n.segment.kind === seg.kind && segmentMatches(n.segment, seg),
    );
    if (!found) break; // 不正セグメントで打ち切り
    pathNodes.push(found);
    cursor = found;
  }

  // ── 各ノードに紐づく ads マップ ───────────────────────────────
  const adsByNodeKey = new Map<string, AssetCard[]>();
  // house ルート → 全 house ads (列表示用)
  adsByNodeKey.set('house', []); // root は ads 直置きせず folders のみ表示
  adsByNodeKey.set('advertiser', []);
  for (const [folderId, ads] of adsByFolderId.entries()) {
    if (folderId === null) {
      adsByNodeKey.set('house/uncategorized', ads);
    } else {
      adsByNodeKey.set(`house-folder:${folderId}`, ads);
    }
  }
  for (const [orgId, ads] of adsByOrgId.entries()) {
    adsByNodeKey.set(`org:${orgId}`, ads);
  }

  return { opsOrgId, tree, pathNodes, adsByNodeKey };
}

function segmentMatches(a: Segment, b: Segment): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'folder' && b.kind === 'folder') return a.folderId === b.folderId;
  if (a.kind === 'org' && b.kind === 'org') return a.orgId === b.orgId;
  return true;
}

// ノードに直接ぶら下がる ads を取り出す (ツリー全部ではなく1階層のみ)
export function adsForNode(node: FolderTreeNode, adsByNodeKey: Map<string, AssetCard[]>): AssetCard[] {
  switch (node.segment.kind) {
    case 'house':
    case 'advertiser':
      return []; // ルートは ads 持たない (children のみ)
    case 'uncategorized':
      return adsByNodeKey.get('house/uncategorized') ?? [];
    case 'folder':
      return adsByNodeKey.get(`house-folder:${node.segment.folderId}`) ?? [];
    case 'org':
      return adsByNodeKey.get(`org:${node.segment.orgId}`) ?? [];
  }
}

// path 上のフォルダID一覧 (パンくず描画など) — 実フォルダのみ
export function realFolderIdsOnPath(pathNodes: FolderTreeNode[]): string[] {
  return pathNodes
    .filter((n) => n.segment.kind === 'folder')
    .map((n) => (n.segment.kind === 'folder' ? n.segment.folderId : ''))
    .filter(Boolean);
}
