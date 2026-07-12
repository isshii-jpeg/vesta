import Link from 'next/link';
import type { FolderTreeNode, ViewMode } from './types';

export function Sidebar({
  tree,
  currentPathKey,
  view,
}: {
  tree: FolderTreeNode[];
  currentPathKey: string;
  view: ViewMode;
}) {
  return (
    // モバイルではフォルダペインを出さない (パンくず + 中央のフォルダカードで移動できる)
    <aside className="hidden w-56 shrink-0 space-y-1 rounded-lg border border-neutral-200 bg-white p-2 text-sm md:block">
      <Link
        href={buildHref('', view)}
        className={
          'block rounded px-2 py-1 ' +
          (currentPathKey === ''
            ? 'bg-brand-600 text-white'
            : 'text-neutral-700 hover:bg-neutral-50')
        }
      >
        🏠 すべて
      </Link>
      {tree.map((root) => (
        <TreeBranch
          key={root.pathKey}
          node={root}
          depth={0}
          currentPathKey={currentPathKey}
          view={view}
        />
      ))}
    </aside>
  );
}

function TreeBranch({
  node,
  depth,
  currentPathKey,
  view,
}: {
  node: FolderTreeNode;
  depth: number;
  currentPathKey: string;
  view: ViewMode;
}) {
  const active = currentPathKey === node.pathKey;
  const isOnPath = currentPathKey.startsWith(node.pathKey);
  const expanded = isOnPath || depth === 0; // ルートは常に展開
  return (
    <div>
      <Link
        href={buildHref(node.pathKey, view)}
        className={
          'flex items-center gap-1.5 truncate rounded px-2 py-1 ' +
          (active
            ? 'bg-brand-600 text-white'
            : isOnPath
              ? 'bg-brand-50 text-brand-900'
              : 'text-neutral-700 hover:bg-neutral-50')
        }
        style={{ paddingLeft: `${0.5 + depth * 0.75}rem` }}
      >
        <span aria-hidden>{node.isVirtual ? '📂' : '📁'}</span>
        <span className="flex-1 truncate">{node.label}</span>
        {node.adCount > 0 && (
          <span
            className={
              'rounded px-1 text-[10px] ' +
              (active
                ? 'bg-white/20 text-white'
                : 'bg-neutral-100 text-neutral-600')
            }
          >
            {node.adCount}
          </span>
        )}
      </Link>
      {expanded && node.children.length > 0 && (
        <div>
          {node.children.map((c) => (
            <TreeBranch
              key={c.pathKey}
              node={c}
              depth={depth + 1}
              currentPathKey={currentPathKey}
              view={view}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function buildHref(pathKey: string, view: ViewMode): string {
  const params = new URLSearchParams();
  if (pathKey) params.set('path', pathKey);
  if (view !== 'icon') params.set('view', view);
  const q = params.toString();
  return q ? `/admin/assets?${q}` : '/admin/assets';
}
