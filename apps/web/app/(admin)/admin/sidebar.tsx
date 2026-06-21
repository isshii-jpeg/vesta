'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { BrandMark } from '@/components/brand';
import { LogoutButton } from '@/components/logout-button';

type NavItem = { href: string; label: string };
type NavSection = { heading?: string; items: NavItem[] };

// ローカル管理者には自分のスコープに関わるセクションだけ見せる。
// EDITOR にはダッシュボード + 端末 (read-only) + アセット (自分のみ) だけ。
// 広告審査 / 広告主 / 管理者管理はグローバル管理者のみ。
function buildSections(role: 'ADMIN' | 'LOCAL_ADMIN' | 'EDITOR'): NavSection[] {
  if (role === 'EDITOR') {
    return [
      { items: [{ href: '/admin', label: 'ダッシュボード' }] },
      {
        heading: '配信運用',
        items: [
          { href: '/admin/players', label: '担当端末' },
          { href: '/admin/assets', label: '自分のアセット' },
          { href: '/admin/wbgt', label: '熱中症指数' },
        ],
      },
    ];
  }

  const isGlobal = role === 'ADMIN';
  const sections: NavSection[] = [
    { items: [{ href: '/admin', label: 'ダッシュボード' }] },
    {
      heading: '配信運用',
      items: [
        { href: '/admin/players', label: '端末' },
        { href: '/admin/playlists', label: 'プレイリスト' },
        { href: '/admin/assets', label: 'アセット' },
        { href: '/admin/rulesets', label: 'ルールセット' },
        { href: '/admin/wbgt', label: '熱中症指数' },
      ],
    },
    {
      heading: 'チーム',
      items: [{ href: '/admin/team', label: '編集者' }],
    },
  ];
  if (isGlobal) {
    sections.push({
      heading: '広告管理',
      items: [
        { href: '/admin/ads', label: '広告審査' },
        { href: '/admin/advertisers', label: '広告主' },
      ],
    });
    sections.push({
      heading: 'システム',
      items: [{ href: '/admin/admins', label: '管理者' }],
    });
  }
  return sections;
}

export function AdminSidebar({
  userEmail,
  userRole,
}: {
  userEmail: string;
  userRole: 'ADMIN' | 'LOCAL_ADMIN' | 'EDITOR';
}) {
  const pathname = usePathname();
  const SECTIONS = buildSections(userRole);

  const isActive = (href: string) => {
    // /admin の完全一致のみ active (他のページ全部に /admin が前置するため)
    if (href === '/admin') return pathname === '/admin';
    return pathname === href || pathname.startsWith(href + '/');
  };

  return (
    <aside className="flex h-screen w-60 shrink-0 flex-col border-r border-neutral-200 bg-white">
      <Link href="/admin" className="flex items-center gap-3 border-b border-neutral-200 px-5 py-4">
        <BrandMark size={28} variant="icon" />
        <span className="text-sm font-bold text-neutral-700">管理コンソール</span>
      </Link>

      <nav className="flex-1 overflow-y-auto px-3 py-4">
        {SECTIONS.map((section, i) => (
          <div key={i} className={i > 0 ? 'mt-6' : ''}>
            {section.heading && (
              <div className="px-2 pb-1 text-xs font-semibold uppercase tracking-wider text-neutral-400">
                {section.heading}
              </div>
            )}
            <ul className="space-y-0.5">
              {section.items.map((item) => {
                const active = isActive(item.href);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      className={
                        active
                          ? 'block rounded-md bg-brand-50 px-3 py-2 text-sm font-medium text-brand-700'
                          : 'block rounded-md px-3 py-2 text-sm text-neutral-700 hover:bg-neutral-100'
                      }
                    >
                      {item.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="border-t border-neutral-200 px-4 py-3 text-xs">
        <div className="truncate text-neutral-600" title={userEmail}>
          {userEmail}
        </div>
        <div className="mt-2">
          <LogoutButton />
        </div>
      </div>
    </aside>
  );
}
