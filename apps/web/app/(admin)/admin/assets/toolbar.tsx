'use client';

import { useRouter } from 'next/navigation';
import { ASSET_SORT_COOKIE, type AssetSort, type SortKey, type ViewMode } from './types';

const SORT_LABEL: Record<SortKey, string> = {
  name: '名前',
  created: '作成日',
  updated: '変更日',
  duration: '秒数',
};

const INPUT = 'rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm';

// 検索ボックスと並び順。検索は ?q= (GET)、並び順は cookie に持ってサーバ側で並べ替える。
export function AssetToolbar({
  query,
  sort,
  pathParam,
  view,
}: {
  query: string;
  sort: AssetSort;
  pathParam: string;
  view: ViewMode;
}) {
  const router = useRouter();

  function saveSort(next: AssetSort) {
    document.cookie = `${ASSET_SORT_COOKIE}=${next.key}:${next.dir}; path=/admin; max-age=31536000; samesite=lax`;
    router.refresh();
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <form action="/admin/assets" className="flex min-w-0 flex-1 items-center gap-2">
        {pathParam && <input type="hidden" name="path" value={pathParam} />}
        {view !== 'icon' && <input type="hidden" name="view" value={view} />}
        <input
          type="search"
          name="q"
          key={query}
          defaultValue={query}
          placeholder="アセットを検索 (名前・アップロードした人・広告主)"
          className={`${INPUT} w-full max-w-sm`}
        />
        <button
          type="submit"
          className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-sm hover:bg-neutral-50"
        >
          検索
        </button>
      </form>
      <div className="flex items-center gap-1 text-sm">
        <label className="flex items-center gap-2 text-neutral-600">
          並び順
          <select
            value={sort.key}
            onChange={(e) => {
              const key = e.target.value as SortKey;
              // 日付は新しい順から、それ以外は昇順から始める
              saveSort({ key, dir: key === 'created' || key === 'updated' ? 'desc' : 'asc' });
            }}
            className={INPUT}
          >
            {(Object.keys(SORT_LABEL) as SortKey[]).map((k) => (
              <option key={k} value={k}>
                {SORT_LABEL[k]}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={() => saveSort({ key: sort.key, dir: sort.dir === 'asc' ? 'desc' : 'asc' })}
          className="rounded-md border border-neutral-300 bg-white px-2 py-1.5 hover:bg-neutral-50"
          title={sort.dir === 'asc' ? '昇順 (クリックで降順)' : '降順 (クリックで昇順)'}
        >
          {sort.dir === 'asc' ? '↑ 昇順' : '↓ 降順'}
        </button>
      </div>
    </div>
  );
}
