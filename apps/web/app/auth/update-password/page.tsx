import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth';
import { UpdatePasswordForm } from './form';

export default async function UpdatePasswordPage() {
  const user = await getCurrentUser();
  if (!user) redirect('/login');

  return (
    <main className="flex min-h-screen items-center justify-center bg-neutral-50 px-4">
      <div className="w-full max-w-sm space-y-6">
        <header className="text-center">
          <div className="mb-4 inline-block h-10 w-10 rounded-lg bg-brand-600" />
          <h1 className="text-2xl font-bold">パスワード設定</h1>
          <p className="mt-2 text-sm text-neutral-600">
            初回ログイン時のパスワードを設定してください。
          </p>
        </header>
        <UpdatePasswordForm role={user.role} />
      </div>
    </main>
  );
}
