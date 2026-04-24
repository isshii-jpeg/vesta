'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { createAdminClient } from '@/lib/supabase/admin';
import { generateRandomPassword } from '@/lib/password-gen';

type SupabaseAuthError = { message: string; code?: string; status?: number };
function humanReadable(e: SupabaseAuthError): string {
  if (e.code === 'over_email_send_rate_limit') return 'Supabase メール送信レート制限';
  if (e.code === 'email_exists' || e.code === 'user_already_exists')
    return 'このメールアドレスは既に Supabase に存在します';
  return `${e.code ?? 'unknown'}: ${e.message}`;
}

function redirectWith(qs: Record<string, string>) {
  const params = new URLSearchParams(qs);
  redirect(`/admin/admins?${params.toString()}`);
}

const CreateSchema = z.object({
  email: z.string().email(),
});

export async function createAdmin(formData: FormData) {
  await requireAdmin();
  const parsed = CreateSchema.safeParse({ email: formData.get('email') });
  if (!parsed.success) redirectWith({ error: '有効なメールアドレスを入力してください' });

  const { email } = parsed.data!;

  const existingProfile = await prisma.user.findUnique({ where: { email } });
  if (existingProfile) redirectWith({ error: 'このメールアドレスは既に登録されています' });

  const adminOrg = await prisma.organization.findFirst({ where: { type: 'ADMIN' } });
  if (!adminOrg) {
    redirectWith({ error: '管理者組織が存在しません (seed が必要)' });
  }

  const supabase = createAdminClient();
  const { data: list } = await supabase.auth.admin.listUsers();
  const supaExisting = list?.users.find((u) => u.email === email);
  if (supaExisting) {
    redirectWith({
      error:
        'このメールアドレスは Supabase 側に残っています。Supabase ダッシュボード Auth → Users から削除してから再試行してください',
    });
  }

  const password = generateRandomPassword(16);

  const result = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true, // 確認メール送信せず即時アクティブ
    user_metadata: { orgId: adminOrg!.id, role: 'ADMIN' },
  });
  if (result.error || !result.data?.user) {
    redirectWith({ error: humanReadable(result.error ?? { message: 'unknown' }) });
  }

  await prisma.user.create({
    data: {
      id: result.data!.user!.id,
      email,
      orgId: adminOrg!.id,
      role: 'ADMIN',
    },
  });

  revalidatePath('/admin/admins');
  // 1度だけ表示用に query param で渡す
  redirectWith({ pw: password, pwEmail: email });
}

export async function deleteAdmin(targetUserId: string) {
  const me = await requireAdmin();

  if (targetUserId === me.id) {
    redirectWith({ error: '自分自身は削除できません' });
  }

  const adminCount = await prisma.user.count({ where: { role: 'ADMIN' } });
  if (adminCount <= 1) {
    redirectWith({ error: '最後の管理者は削除できません' });
  }

  // FK 違反になる可能性あり (reviewedAds / createdLists / invitesSent などの参照)
  // まずは Prisma で削除を試み、エラー時は分かりやすいメッセージで戻す
  try {
    const supabase = createAdminClient();
    await supabase.auth.admin.deleteUser(targetUserId);
    await prisma.user.delete({ where: { id: targetUserId } });
  } catch (e) {
    redirectWith({
      error:
        '削除に失敗しました (この管理者が広告審査やプレイリスト作成等の履歴を持っているため)。Supabase Auth からのみログイン無効化することで実質的に停止できます。',
    });
  }

  revalidatePath('/admin/admins');
  redirectWith({ ok: 'ユーザーを削除しました' });
}
