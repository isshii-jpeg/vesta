import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { prisma } from '@/lib/prisma';
import type { UserRole } from '@prisma/client';
import { UpdatePasswordForm } from './form';

export default async function UpdatePasswordPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.email) redirect('/login');

  // Implicit flow で landing してきた招待 user は profile 未作成のことがある
  // user_metadata の orgId/role から埋める。承諾済みの Invite を更新。
  let profile = await prisma.user.findUnique({ where: { id: user.id } });
  if (!profile) {
    const metadata = user.user_metadata as {
      orgId?: string;
      role?: UserRole;
    };
    if (!metadata.orgId || !metadata.role) {
      await supabase.auth.signOut();
      redirect('/login?error=missing_metadata');
    }
    profile = await prisma.user.create({
      data: {
        id: user.id,
        email: user.email,
        orgId: metadata.orgId,
        role: metadata.role,
      },
    });
    await prisma.invite.updateMany({
      where: { email: user.email, acceptedAt: null },
      data: { acceptedAt: new Date() },
    });
  }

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
