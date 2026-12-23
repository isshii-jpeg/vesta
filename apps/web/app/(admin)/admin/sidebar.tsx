'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { BrandMark } from '@/components/brand';
import { LogoutButton } from '@/components/logout-button';

type NavItem = { href: string; label: string; badge?: number };
type NavSection = { heading?: string; items: NavItem[] };

// ローカル管理者には自分のスコープに関わるセクションだけ見せる。
// 店舗管理者 (EDITOR) は「ダッシュボード / 店舗の端末 / アセット」の 3 画面のみ。
// 広告審査 / 広告主 / 管理者管理はグローバル管理者のみ。
function buildSections(role: 'ADMIN' | 'LOCAL_ADMIN' | 'EDITOR', pendingRequests = 0): NavSection[] {
  if (role === 'EDITOR') {
    return [
      {
        items: [
          { href: '/admin', label: 'ダッシュボード' },
          { href: '/admin/players', label: '店舗の端末' },
          { href: '/admin/assets', label: 'アセット' },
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
        // ルールセット (DYNAMIC モード) は MatchUp だけが使う
        ...(isGlobal ? [{ href: '/admin/rulesets', label: 'ルールセット' }] : []),
        { href: '/admin/wbgt', label: '熱中症指数' },
      ],
    },
    {
      heading: 'チーム',
      items: [{ href: '/admin/team', label: '店舗管理者' }],
    },
  ];
  if (isGlobal) {
    sections.push({
      heading: '広告管理',
      items: [
        { href: '/admin/ads', label: '広告審査' },
        { href: '/admin/ad-insertion', label: '広告挿入' },
        { href: '/admin/advertisers', label: '広告主' },
        { href: '/admin/lead-qr', label: '広告主募集 QR' },
      ],
    });
    sections.push({
      heading: '施設',
      items: [
        { href: '/admin/schedule-requests', label: '営業時間の変更依頼', badge: pendingRequests },
        { href: '/admin/history', label: '変更履歴' },
      ],
    });
    sections.push({
      heading: 'システム',
      items: [
        { href: '/admin/admins', label: '管理者' },
        { href: '/admin/system/facility-rules', label: '施設の決まり' },
        { href: '/admin/system/wbgt-source', label: 'WBGT データ取得元' },
        { href: '/admin/api-tokens', label: '管理 API トークン' },
      ],
    });
  }
  return sections;
}

// マニュアル (/manual) を開いたときに最初に見せる章
const MANUAL_ANCHOR: Record<'ADMIN' | 'LOCAL_ADMIN' | 'EDITOR', string> = {
  ADMIN: 'global',
  LOCAL_ADMIN: 'local',
  EDITOR: 'editor',
};

export function AdminSidebar({
  userEmail,
  userRole,
  pendingRequests = 0,
}: {
  userEmail: string;
  userRole: 'ADMIN' | 'LOCAL_ADMIN' | 'EDITOR';
  // MatchUp 用: 未処理の営業時間の変更依頼の数
  pendingRequests?: number;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const SECTIONS = buildSections(userRole, pendingRequests);

  // ページ遷移したらドロワーを閉じる
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  const isActive = (href: string) => {
    // /admin の完全一致のみ active (他のページ全部に /admin が前置するため)
    if (href === '/admin') return pathname === '/admin';
    return pathname === href || pathname.startsWith(href + '/');
  };

  const nav = (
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
                        ? 'block rounded-md bg-brand-50 px-3 py-2.5 text-sm font-medium text-brand-700'
                        : 'block rounded-md px-3 py-2.5 text-sm text-neutral-700 hover:bg-neutral-100'
                    }
                  >
                    {item.label}
                    {item.badge ? (
                      <span className="ml-2 rounded-full bg-brand-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                        {item.badge}
                      </span>
                    ) : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );

  const footer = (
    <div className="border-t border-neutral-200 px-4 py-3 text-xs">
      <a
        href={`/manual#${MANUAL_ANCHOR[userRole]}`}
        target="_blank"
        rel="noopener"
        className="mb-3 flex items-center gap-2 rounded-md px-2 py-2 text-sm text-neutral-700 hover:bg-neutral-100"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5v14z" />
          <path d="M6.5 17A2.5 2.5 0 0 0 4 19.5 2.5 2.5 0 0 0 6.5 22H20v-5" />
        </svg>
        マニュアル
      </a>
      <div className="truncate text-neutral-600" title={userEmail}>
        {userEmail}
      </div>
      <div className="mt-2">
        <LogoutButton />
      </div>
    </div>
  );

  return (
    <>
      {/* ── モバイル: 固定トップバー (md 未満) ─────────────────── */}
      <header className="fixed inset-x-0 top-0 z-40 flex h-14 items-center justify-between border-b border-neutral-200 bg-white px-4 md:hidden">
        <Link href="/admin" className="flex min-w-0 items-center gap-2">
          <BrandMark size={24} variant="icon" />
          <span className="truncate text-sm font-bold text-neutral-700">管理コンソール</span>
        </Link>
        <button
          type="button"
          aria-label="メニューを開く"
          onClick={() => setOpen(true)}
          className="-mr-2 flex h-11 w-11 items-center justify-center rounded-md text-neutral-700 hover:bg-neutral-100"
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <line x1="4" y1="6" x2="20" y2="6" />
            <line x1="4" y1="12" x2="20" y2="12" />
            <line x1="4" y1="18" x2="20" y2="18" />
          </svg>
        </button>
      </header>

      {/* ── モバイル: ドロワー ─────────────────────────────────── */}
      {open && (
        <div className="fixed inset-0 z-50 md:hidden">
          {/* 背景 (タップで閉じる) */}
          <div
            className="absolute inset-0 bg-black/40"
            onClick={() => setOpen(false)}
            aria-hidden="true"
          />
          <aside className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-neutral-200 px-5 py-4">
              <div className="flex items-center gap-3">
                <BrandMark size={28} variant="icon" />
                <span className="text-sm font-bold text-neutral-700">管理コンソール</span>
              </div>
              <button
                type="button"
                aria-label="メニューを閉じる"
                onClick={() => setOpen(false)}
                className="-mr-2 flex h-11 w-11 items-center justify-center rounded-md text-neutral-500 hover:bg-neutral-100"
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <line x1="6" y1="6" x2="18" y2="18" />
                  <line x1="18" y1="6" x2="6" y2="18" />
                </svg>
              </button>
            </div>
            {nav}
            {footer}
          </aside>
        </div>
      )}

      {/* ── デスクトップ: 常設サイドバー (md 以上) ─────────────── */}
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-neutral-200 bg-white md:flex">
        <Link href="/admin" className="flex items-center gap-3 border-b border-neutral-200 px-5 py-4">
          <BrandMark size={28} variant="icon" />
          <span className="text-sm font-bold text-neutral-700">管理コンソール</span>
        </Link>
        {nav}
        {footer}
      </aside>
    </>
  );
}
