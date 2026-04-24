import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth';
import { LoginForm } from './login-form';

export default async function LoginPage() {
  const user = await getCurrentUser();
  if (user) redirect(user.role === 'ADMIN' ? '/admin' : '/advertiser');

  return (
    <main className="flex min-h-screen items-center justify-center bg-neutral-50 px-4">
      <div className="w-full max-w-sm space-y-6">
        <header className="text-center">
          <div className="mb-4 inline-block h-10 w-10 rounded-lg bg-brand-600" />
          <h1 className="text-2xl font-bold">MatchUp にログイン</h1>
        </header>
        <LoginForm />
      </div>
    </main>
  );
}
