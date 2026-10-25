import { redirect } from 'next/navigation';
import { getAuthState } from '@/lib/auth';
import { BrandMark } from '@/components/brand';
import { LoginForm } from './login-form';

export default async function LoginPage() {
  const state = await getAuthState();
  if (state.kind === 'mfa_pending') redirect('/auth/mfa');
  if (state.kind === 'ok') {
    const { user } = state;
    redirect(user.role === 'ADMIN' || user.role === 'LOCAL_ADMIN' ? '/admin' : '/advertiser');
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-neutral-50 px-4">
      <div className="w-full max-w-sm space-y-6">
        <header className="flex flex-col items-center space-y-3">
          <BrandMark size={56} variant="wordmark" />
          <p className="text-sm text-neutral-600">サイネージ広告配信管理</p>
        </header>
        <LoginForm />
      </div>
    </main>
  );
}
