'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireAdmin, requireGlobalAdmin } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { createAdminClient } from '@/lib/supabase/admin';
import { generateRandomPassword } from '@/lib/password-gen';
import { audit } from '@/lib/audit';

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
  role: z.enum(['ADMIN', 'LOCAL_ADMIN']),
});

export async function createAdmin(formData: FormData) {
  // 管理者の追加はグローバル管理者のみ
  await requireGlobalAdmin();
  const parsed = CreateSchema.safeParse({
    email: formData.get('email'),
    role: formData.get('role'),
  });
  if (!parsed.success) redirectWith({ error: '入力内容を確認してください' });

  const { email, role } = parsed.data!;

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
    user_metadata: { orgId: adminOrg!.id, role },
  });
  if (result.error || !result.data?.user) {
    redirectWith({ error: humanReadable(result.error ?? { message: 'unknown' }) });
  }

  await prisma.user.create({
    data: {
      id: result.data!.user!.id,
      email,
      orgId: adminOrg!.id,
      role,
    },
  });

  revalidatePath('/admin/admins');
  // 1度だけ表示用に query param で渡す
  redirectWith({ pw: password, pwEmail: email });
}

export async function deleteAdmin(targetUserId: string) {
  // グローバル管理者のみが他の管理者を削除可能
  const me = await requireGlobalAdmin();

  if (targetUserId === me.id) {
    redirectWith({ error: '自分自身は削除できません' });
  }

  const globalAdminCount = await prisma.user.count({ where: { role: 'ADMIN' } });
  if (globalAdminCount <= 1) {
    const target = await prisma.user.findUnique({ where: { id: targetUserId } });
    if (target?.role === 'ADMIN') {
      redirectWith({ error: '最後のグローバル管理者は削除できません' });
    }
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

// 2段階認証のリセット (認証アプリの紛失など)。グローバル管理者のみ、自分以外が対象。
// 対象者の 2段階認証済みセッションも全て無効にし、次のアクセスで再登録させる。
export async function resetAdminMfa(targetUserId: string) {
  const me = await requireGlobalAdmin();
  if (targetUserId === me.id) {
    redirectWith({ error: '自分自身の 2段階認証はリセットできません。他のグローバル管理者に依頼してください' });
  }
  const target = await prisma.user.findUnique({ where: { id: targetUserId } });
  if (!target || (target.role !== 'ADMIN' && target.role !== 'LOCAL_ADMIN')) {
    redirectWith({ error: '対象の管理者が見つかりません' });
  }

  await prisma.$transaction([
    prisma.user.update({
      where: { id: targetUserId },
      data: {
        mfaMethod: null,
        mfaTotpSecret: null,
        mfaTotpPendingSecret: null,
        mfaTotpLastStep: null,
        mfaEnrolledAt: null,
        mfaFailedAttempts: 0,
        mfaLockedUntil: null,
      },
    }),
    prisma.mfaVerifiedSession.deleteMany({ where: { userId: targetUserId } }),
    prisma.mfaEmailCode.deleteMany({ where: { userId: targetUserId } }),
  ]);
  await audit({ user: me, action: 'MFA_RESET', targetKind: 'user', targetId: targetUserId });

  revalidatePath('/admin/admins');
  redirectWith({ ok: `${target!.email} の 2段階認証をリセットしました。次回ログイン時に再設定が必要です` });
}

// 施設の「制限モード」(lib/facility-restriction.ts) のオン・オフ。グローバル管理者のみ。
// オンの施設では、端末の設定と再読込以外のリモート操作は MatchUp だけが行う。
// 稼働中の施設は、施設へ知らせてからオンにする。
export async function setFacilityRestricted(targetUserId: string, formData: FormData) {
  const me = await requireGlobalAdmin();
  const next = formData.get('next') === 'on';
  const target = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: { email: true, role: true, facilityRestricted: true },
  });
  if (!target || target.role !== 'LOCAL_ADMIN') {
    redirectWith({ error: '対象のローカル管理者が見つかりません' });
  }
  if (target!.facilityRestricted !== next) {
    await prisma.user.update({ where: { id: targetUserId }, data: { facilityRestricted: next } });
    await audit({
      user: me,
      action: 'FACILITY_RESTRICTION_CHANGED',
      targetKind: 'user',
      targetId: targetUserId,
      meta: { email: target!.email, before: target!.facilityRestricted, after: next },
    });
  }
  revalidatePath('/admin/admins');
  redirectWith({
    ok: `${target!.email} の制限モードを${next ? 'オン' : 'オフ'}にしました`,
  });
}
