import { requireAdmin } from '@/lib/auth';
import { displayLoginName } from '@/lib/store-login';
import { AdminSidebar } from './sidebar';

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireAdmin();

  return (
    <div className="flex min-h-screen bg-neutral-50">
      <AdminSidebar
        userEmail={displayLoginName(user.email)}
        userRole={
          user.role === 'EDITOR'
            ? 'EDITOR'
            : user.role === 'LOCAL_ADMIN'
              ? 'LOCAL_ADMIN'
              : 'ADMIN'
        }
      />
      {/* モバイルは固定トップバー (h-14) の分だけ上に余白を取る */}
      <main className="flex-1 overflow-x-hidden pt-14 md:pt-0">
        <div className="mx-auto max-w-7xl px-4 py-5 md:px-8 md:py-8">{children}</div>
      </main>
    </div>
  );
}
