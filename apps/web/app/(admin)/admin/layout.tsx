import Link from 'next/link';
import { requireAdmin } from '@/lib/auth';
import { BrandMark } from '@/components/brand';
import { LogoutButton } from '@/components/logout-button';

const NAV = [
  { href: '/admin', label: 'ダッシュボード' },
  { href: '/admin/players', label: '端末' },
  { href: '/admin/playlists', label: 'プレイリスト' },
  { href: '/admin/assets', label: 'アセット' },
  { href: '/admin/rulesets', label: 'ルールセット' },
  { href: '/admin/ads', label: '広告審査' },
  { href: '/admin/advertisers', label: '広告主' },
  { href: '/admin/wbgt', label: '熱中症指数' },
  { href: '/admin/admins', label: '管理者' },
];

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireAdmin();

  return (
    <div className="min-h-screen bg-neutral-50">
      <header className="border-b border-neutral-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-6 px-6 py-3">
          <div className="flex items-center gap-6">
            <Link href="/admin" className="flex items-center gap-2">
              <BrandMark size={20} />
              <span className="font-bold">MatchUp 管理</span>
            </Link>
            <nav className="flex gap-4 text-sm text-neutral-700">
              {NAV.map((item) => (
                <Link key={item.href} href={item.href} className="hover:text-brand-700">
                  {item.label}
                </Link>
              ))}
            </nav>
          </div>
          <div className="flex items-center gap-3 text-sm">
            <span className="text-neutral-600">{user.email}</span>
            <LogoutButton />
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-6 py-8">{children}</main>
    </div>
  );
}
