'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import type { ViewMode } from './types';

const STORAGE_KEY = 'matchup.admin.assets.view';

export function ViewSwitcher({
  current,
  pathParam,
}: {
  current: ViewMode;
  pathParam: string;
}) {
  // 選択した view を localStorage に保存しておき、次回 ?view 未指定でアクセスしたときに復元する
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, current);
    } catch {}
  }, [current]);

  const options: { value: ViewMode; label: string; icon: string }[] = [
    { value: 'icon', label: 'アイコン', icon: '▦' },
    { value: 'list', label: 'リスト', icon: '☰' },
    { value: 'column', label: 'カラム', icon: '⋮⋮⋮' },
  ];

  return (
    <div className="flex rounded-md border border-neutral-300 bg-white p-0.5 text-xs">
      {options.map((o) => {
        const params = new URLSearchParams();
        if (pathParam) params.set('path', pathParam);
        params.set('view', o.value);
        const href = `/admin/assets?${params.toString()}`;
        const active = current === o.value;
        return (
          <Link
            key={o.value}
            href={href}
            className={
              'flex items-center gap-1 rounded px-2 py-1 ' +
              (active
                ? 'bg-brand-600 text-white'
                : 'text-neutral-600 hover:bg-neutral-100')
            }
            title={o.label}
          >
            <span aria-hidden>{o.icon}</span>
            <span className="hidden sm:inline">{o.label}</span>
          </Link>
        );
      })}
    </div>
  );
}

