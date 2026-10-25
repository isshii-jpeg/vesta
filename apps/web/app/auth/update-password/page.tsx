import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getAuthState } from '@/lib/auth';
import { ensureProfileFromInvite } from '@/lib/invite-profile';
import { UpdatePasswordForm } from './form';

export default async function UpdatePasswordPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.email) redirect('/login');

  // Implicit flow で landing してきた招待 user は profile 未作成のことがある。
  // role / orgId はサーバ側の Invite 行から埋める (user_metadata は本人が書き換えられるので使わない)。
  const profile = await ensureProfileFromInvite(user.id, user.email);
  if (!profile) {
    await supabase.auth.signOut();
    redirect('/login?error=missing_invite');
  }

  // 2段階認証が必須のロールは、パスワード変更も 2段階認証を済ませてから
  const state = await getAuthState();
  if (state.kind === 'mfa_pending') redirect('/auth/mfa');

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
        <UpdatePasswordForm role={profile.role} />
      </div>
    </main>
  );
}
