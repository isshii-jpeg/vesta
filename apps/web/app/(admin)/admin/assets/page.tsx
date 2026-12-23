import { isUserRestricted } from '@/lib/facility-restriction';
import Link from 'next/link';
import { cookies } from 'next/headers';
import { prisma } from '@/lib/prisma';
import { requireAdmin, isLocalAdmin, isEditor, adminScopeWhere } from '@/lib/auth';
import { listAssignableAdmins } from '@/lib/admin-scope';
import { loadAssetsData, adsForNode, searchAssets } from './tree';
import {
  ASSET_SORT_COOKIE,
  parseAssetSort,
  type AssetCard,
  type FolderTreeNode,
  type ViewMode,
} from './types';
import { AssetToolbar } from './toolbar';
import { Sidebar } from './sidebar';
import { ViewSwitcher } from './view-switcher';
import { NewFolderButton } from './folder-menu';
import { AssetUploadForm } from './upload-form';
import { IconView } from './view-icon';
import { ListView } from './view-list';
import { ColumnView, type ColumnData } from './view-column';
import type { MoveTarget } from './move-menu';

function parseView(raw: string | undefined): ViewMode {
  return raw === 'list' || raw === 'column' ? raw : 'icon';
}

// 全 house フォルダをフラットに「親 / 子 / 孫」表記で吐く (移動先選択用)
function flattenHouseFolders(houseNode: FolderTreeNode): MoveTarget[] {
  const result: MoveTarget[] = [{ id: null, label: '未分類 (フォルダなし)' }];
  function walk(node: FolderTreeNode, ancestors: string[]) {
    if (node.isVirtual) return;
    if (node.segment.kind === 'folder') {
      const path = [...ancestors, node.label];
      result.push({ id: node.segment.folderId, label: path.join(' / ') });
      for (const c of node.children) walk(c, path);
    }
  }
  for (const c of houseNode.children) walk(c, []);
  return result;
}

export default async function AssetsPage({
  searchParams,
}: {
  searchParams: Promise<{ path?: string; view?: string; q?: string }>;
}) {
  const user = await requireAdmin();
  const uploadRestricted = await isUserRestricted(user);
  const local = isLocalAdmin(user);
  const editor = isEditor(user);
  const sp = await searchParams;
  const view = parseView(sp.view);
  const pathParam = sp.path ?? '';
  const query = (sp.q ?? '').trim();
  const sort = parseAssetSort((await cookies()).get(ASSET_SORT_COOKIE)?.value);

  // LOCAL_ADMIN / EDITOR は自分の createdById でフィルタ。
  // EDITOR (店舗管理者) はさらに広告主ブランチ・空の共有フォルダも非表示。
  const data = await loadAssetsData(pathParam, local || editor ? user.id : null, {
    storeView: editor,
    // グローバル管理者には全員ぶんの素材が見えるので、未分類をアップロードした人ごとに分ける
    splitByOwner: !local && !editor,
    sort,
  });
  const playlists = editor
    ? []
    : await prisma.playlist.findMany({
        where: { ...adminScopeWhere(user), deviceLocal: false },
        orderBy: { createdAt: 'desc' },
        select: { id: true, name: true },
      });
  const ownerOptions = local || editor ? [] : await listAssignableAdmins();

  const currentNode = data.pathNodes[data.pathNodes.length - 1] ?? null;
  const houseRoot = data.tree.find((n) => n.segment.kind === 'house')!;
  const moveTargets = flattenHouseFolders(houseRoot);

  // ── breadcrumb 用ノード列 ──────────────────────────────────────
  const crumbs = [
    { pathKey: '', label: 'アセット' },
    ...data.pathNodes.map((n) => ({ pathKey: n.pathKey, label: n.label })),
  ];

  // ── サイドバー用 currentPathKey ────────────────────────────────
  const currentPathKey = currentNode?.pathKey ?? '';

  // ── 中央表示用: サブフォルダ + ads ─────────────────────────────
  const subFolders = currentNode ? currentNode.children : data.tree;
  const assets = currentNode ? adsForNode(currentNode, data.adsByNodeKey) : [];
  // 検索中はフォルダをまたいで全アセットから探し、結果を平たく並べる
  const results = query ? searchAssets(data.allCards, query) : null;

  // ── カラムビュー用データ ──────────────────────────────────────
  const columns: ColumnData[] = buildColumns(data.tree, data.pathNodes, data.adsByNodeKey);

  // アップロード可能か (アップロード先フォルダの判定)
  // ルート/広告主系 ノードでは folderId なし、house 系では実フォルダに保存
  const isHouseRealFolder =
    currentNode?.segment.kind === 'folder' && !currentNode.isVirtual;
  const uploadFolderId =
    currentNode?.segment.kind === 'folder' ? currentNode.segment.folderId : null;
  const uploadFolderLabel = isHouseRealFolder
    ? currentNode!.label
    : '未分類';
  const isAdvertiserContext =
    currentNode?.segment.kind === 'advertiser' || currentNode?.segment.kind === 'org';

  // 新規フォルダ作成の parentId 決定
  // - house ルート → null (top-level)
  // - house 実フォルダ → そのフォルダIDを親に
  // - その他 (広告主側など) → 作成ボタン非表示
  // 店舗管理者はフォルダ作成不可 (フォルダは全管理者共有のため)
  const canCreateFolder =
    !editor &&
    (currentNode === null ||
      currentNode.segment.kind === 'house' ||
      (currentNode.segment.kind === 'folder' && !currentNode.isVirtual));
  const newFolderParentId =
    currentNode?.segment.kind === 'folder' ? currentNode.segment.folderId : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Breadcrumb crumbs={crumbs} view={view} />
        <div className="flex items-center gap-2">
          {canCreateFolder && <NewFolderButton parentId={newFolderParentId} />}
          <ViewSwitcher current={view} pathParam={pathParam} />
        </div>
      </div>

      {!isAdvertiserContext && (
        <details className="rounded-lg border border-neutral-200 bg-white">
          <summary className="cursor-pointer px-4 py-2 text-sm font-medium hover:bg-neutral-50">
            + 新規アセットをアップロード
          </summary>
          <div className="border-t border-neutral-200 p-4">
            <AssetUploadForm
              playlists={playlists}
              defaultFolderId={uploadFolderId}
              folderLabel={uploadFolderLabel}
              restricted={uploadRestricted}
            />
          </div>
        </details>
      )}

      <AssetToolbar query={query} sort={sort} pathParam={pathParam} view={view} />

      <div className="flex gap-4">
        <Sidebar tree={data.tree} currentPathKey={currentPathKey} view={view} />
        <main className="flex-1 min-w-0">
          {results && (
            <div className="space-y-3">
              <p className="text-sm text-neutral-600">
                「{query}」の検索結果: {results.length} 件
                <Link
                  href={(() => {
                    const params = new URLSearchParams();
                    if (pathParam) params.set('path', pathParam);
                    if (view !== 'icon') params.set('view', view);
                    const q = params.toString();
                    return q ? `/admin/assets?${q}` : '/admin/assets';
                  })()}
                  className="ml-3 text-brand-700 underline"
                >
                  検索を解除
                </Link>
              </p>
              {/* カラム表示はフォルダ階層が前提なので、検索結果はリストで出す */}
              {view === 'icon' ? (
                <IconView
                  subFolders={[]}
                  assets={results}
                  moveTargets={moveTargets}
                  playlists={playlists}
                  emptyText="一致するアセットがありません。"
                />
              ) : (
                <ListView
                  subFolders={[]}
                  assets={results}
                  moveTargets={moveTargets}
                  playlists={playlists}
                  ownerOptions={ownerOptions}
                  canManageOwners={!local}
                  emptyText="一致するアセットがありません。"
                />
              )}
            </div>
          )}
          {!results && view === 'icon' && (
            <IconView
              subFolders={subFolders}
              assets={assets}
              moveTargets={moveTargets}
              playlists={playlists}
            />
          )}
          {!results && view === 'list' && (
            <ListView
              subFolders={subFolders}
              assets={assets}
              moveTargets={moveTargets}
              playlists={playlists}
              ownerOptions={ownerOptions}
              canManageOwners={!local}
            />
          )}
          {!results && view === 'column' && (
            <ColumnView
              columns={columns}
              moveTargets={moveTargets}
              playlists={playlists}
              pathPrefix={pathParam}
            />
          )}
        </main>
      </div>
    </div>
  );
}

function Breadcrumb({
  crumbs,
  view,
}: {
  crumbs: { pathKey: string; label: string }[];
  view: ViewMode;
}) {
  return (
    <nav className="flex items-center gap-1 text-sm">
      {crumbs.map((c, i) => {
        const params = new URLSearchParams();
        if (c.pathKey) params.set('path', c.pathKey);
        if (view !== 'icon') params.set('view', view);
        const q = params.toString();
        const href = q ? `/admin/assets?${q}` : '/admin/assets';
        const isLast = i === crumbs.length - 1;
        return (
          <span key={c.pathKey || 'root'} className="flex items-center gap-1">
            {i > 0 && <span className="text-neutral-400">›</span>}
            {isLast ? (
              <span className="font-semibold">{c.label}</span>
            ) : (
              <Link href={href} className="text-neutral-600 hover:text-brand-700">
                {c.label}
              </Link>
            )}
          </span>
        );
      })}
    </nav>
  );
}

// path 上の各ノードについて、その「子の一覧」を1列として並べる。
// e.g. path=[house, folderA] → columns = [{parent: root, children: [house, advertiser]},
//                                          {parent: house, children: house.children},
//                                          {parent: folderA, children + assets of folderA}]
function buildColumns(
  rootChildren: FolderTreeNode[],
  pathNodes: FolderTreeNode[],
  adsByNodeKey: Map<string, AssetCard[]>,
): ColumnData[] {
  const columns: ColumnData[] = [];
  // 第1列 (ルート)
  columns.push({
    parentPathKey: '',
    parentLabel: 'アセット',
    subFolders: rootChildren,
    assets: [],
    activeChildPathKey: pathNodes[0]?.pathKey ?? null,
  });
  // path 上の各ノードについて、そのノードの「子」を1列として追加
  pathNodes.forEach((node, i) => {
    columns.push({
      parentPathKey: node.pathKey,
      parentLabel: node.label,
      subFolders: node.children,
      assets: adsForNode(node, adsByNodeKey),
      activeChildPathKey: pathNodes[i + 1]?.pathKey ?? null,
    });
  });
  return columns;
}
