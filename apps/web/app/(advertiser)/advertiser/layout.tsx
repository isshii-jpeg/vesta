import Link from 'next/link';
import { requireAdvertiser } from '@/lib/auth';
import { BrandMark } from '@/components/brand';
import { LogoutButton } from '@/components/logout-button';

const NAV = [
  { href: '/advertiser', label: 'ダッシュボード' },
  { href: '/advertiser/campaigns', label: 'キャンペーン' },
  { href: '/advertiser/ads', label: '広告' },
];

export default async function AdvertiserLayout({ children }: { children: React.ReactNode }) {
  const user = await requireAdvertiser();

  return (
    <div className="min-h-screen bg-neutral-50">
      <header className="border-b border-neutral-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-6 px-6 py-3">
          <div className="flex items-center gap-6">
            <Link href="/advertiser" className="flex items-center gap-2">
              <BrandMark size={26} variant="icon" />
              <span className="text-sm font-bold text-neutral-700">広告主ポータル</span>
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
            <a href="/manual#advertiser" target="_blank" rel="noopener" className="text-neutral-700 hover:text-brand-700">
              マニュアル
            </a>
            <span className="text-neutral-600">{user.orgName} / {user.email}</span>
            <LogoutButton />
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-6 py-8">{children}</main>
    </div>
  );
}
