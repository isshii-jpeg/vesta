'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { createAdminClient } from '@/lib/supabase/admin';

// Supabase auth-js が投げる AuthApiError には code/status が乗る
type SupabaseAuthError = { message: string; code?: string; status?: number };

function humanReadableAuthError(e: SupabaseAuthError): string {
  if (e.code === 'over_email_send_rate_limit') {
    return 'Supabase のメール送信レート制限に達しています。1時間ほど待つか、カスタム SMTP を設定してください (Supabase: Authentication → Emails → SMTP Settings)';
  }
  if (e.code === 'email_exists' || e.code === 'user_already_exists') {
    return 'このメールアドレスは既に別のユーザーに使われています';
  }
  return `${e.code ?? 'unknown'}: ${e.message}`;
}

function redirectWith(error?: string, success?: string) {
  const params = new URLSearchParams();
  if (error) params.set('error', error);
  if (success) params.set('ok', success);
  const qs = params.toString();
  redirect(`/admin/advertisers${qs ? `?${qs}` : ''}`);
}

const InviteSchema = z.object({
  email: z.string().email(),
  orgName: z.string().min(1).max(200),
});

export async function inviteAdvertiser(formData: FormData) {
  const admin = await requireAdmin();
  const parsed = InviteSchema.safeParse({
    email: formData.get('email'),
    orgName: formData.get('orgName'),
  });
  if (!parsed.success) {
    throw new Error('メールアドレスと組織名を確認してください');
  }

  const existingUser = await prisma.user.findUnique({ where: { email: parsed.data.email } });
  if (existingUser) {
    throw new Error('このメールアドレスは既に登録されています');
  }

  // 1. 広告主組織を作成 (招待単位で1組織を新規作成)
  const org = await prisma.organization.create({
    data: { type: 'ADVERTISER', name: parsed.data.orgName },
  });

  // 2. 招待レコード (期限7日)
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  await prisma.invite.create({
    data: {
      email: parsed.data.email,
      orgId: org.id,
      role: 'ADVERTISER_ADMIN',
      invitedById: admin.id,
      expiresAt,
    },
  });

  // 3. Supabase Auth に招待メール送信
  // metadata に orgId/role を含めておき、callback 時に User profile を作る
  const supabase = createAdminClient();
  const origin = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3001';
  const { error } = await supabase.auth.admin.inviteUserByEmail(parsed.data.email, {
    data: { orgId: org.id, role: 'ADVERTISER_ADMIN' },
    redirectTo: `${origin}/auth/callback?next=/auth/update-password`,
  });
  if (error) {
    // 整合性のため Org/Invite は残しておく (admin が再送できる)
    revalidatePath('/admin/advertisers');
    redirectWith(humanReadableAuthError(error));
  }

  revalidatePath('/admin/advertisers');
  redirectWith(undefined, `${parsed.data.email} に招待を送信しました`);
}

// ─────────────────────────────────────────────────────────────
// 再招待
// ─────────────────────────────────────────────────────────────
//
// パスワード設定前に招待メールを見失った / リダイレクト URL 許可リスト未設定で
// 詰んだ広告主を救済する。
//
// 方針: Supabase 側にパスワード未設定の stuck user が居たら一度削除し、新しい
// 招待トークンを発行する (有効期限も7日延長)。既に Prisma の User profile まで
// 作られている = 承諾済みケースは拒否する (誤爆で本物のユーザーを消さない)。
// ─────────────────────────────────────────────────────────────
// 直接作成 (メール招待なし)
// ─────────────────────────────────────────────────────────────
//
// レート制限回避用 / 開発時 / 広告主と直接やり取りして初期パスワードを手渡せる
// 場合の緊急避難的フロー。Supabase のメール送信を介さず、
// createUser で email_confirm=true にして即時ログイン可能なアカウントを作る。
//
// 管理者が初期パスワードを広告主に口頭/Slack/別メールなどで伝える前提。
const DirectSchema = z.object({
  email: z.string().email(),
  orgName: z.string().min(1).max(200),
  password: z.string().min(8).max(100),
});

export async function createAdvertiserDirect(formData: FormData) {
  await requireAdmin();
  const parsed = DirectSchema.safeParse({
    email: formData.get('email'),
    orgName: formData.get('orgName'),
    password: formData.get('password'),
  });
  if (!parsed.success) {
    redirectWith('メールアドレス / 組織名 / パスワード (8文字以上) を確認してください');
  }

  const { email, orgName, password } = parsed.data!;

  const existingProfile = await prisma.user.findUnique({ where: { email } });
  if (existingProfile) redirectWith('このメールアドレスは既に登録されています');

  const supabase = createAdminClient();
  const { data: list } = await supabase.auth.admin.listUsers();
  const supaExisting = list?.users.find((u) => u.email === email);
  if (supaExisting) {
    redirectWith(
      'このメールアドレスは Supabase に残っています。キャンセル機能や Supabase ダッシュボードで削除してから再試行してください',
    );
  }

  // Org 先に作る (user_metadata に orgId を入れるため)
  const org = await prisma.organization.create({
    data: { type: 'ADVERTISER', name: orgName },
  });

  const createResult = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true, // メール認証済みとして作る (確認メール送信されない)
    user_metadata: { orgId: org.id, role: 'ADVERTISER_ADMIN' },
  });
  const newUser = createResult.data?.user;
  if (createResult.error || !newUser) {
    // rollback
    await prisma.organization.delete({ where: { id: org.id } });
    redirectWith(humanReadableAuthError(createResult.error ?? { message: 'unknown' }));
  }

  await prisma.user.create({
    data: {
      id: newUser!.id,
      email,
      orgId: org.id,
      role: 'ADVERTISER_ADMIN',
    },
  });

  revalidatePath('/admin/advertisers');
  redirectWith(
    undefined,
    `${email} を作成しました (組織「${orgName}」)。初期パスワードを広告主に共有してください`,
  );
}

export async function resendInvite(inviteId: string) {
  await requireAdmin();
  const invite = await prisma.invite.findUnique({ where: { id: inviteId } });
  if (!invite) redirectWith('招待が見つかりません');
  if (invite!.acceptedAt) redirectWith('この招待は既に承諾されています');

  const supabase = createAdminClient();

  // 先にメール送信を試す — rate limit 等に当たるなら副作用を出さずに戻る
  //   inviteUserByEmail は user が既に居れば "already registered" 系のエラーを返す。
  //   その場合だけ stuck user を削除して再試行する。
  const origin = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3001';
  const inviteOpts = {
    data: { orgId: invite!.orgId, role: invite!.role },
    redirectTo: `${origin}/auth/callback?next=/auth/update-password`,
  };

  let { error } = await supabase.auth.admin.inviteUserByEmail(invite!.email, inviteOpts);

  if (error && (error.code === 'email_exists' || error.code === 'user_already_exists')) {
    // stuck user が残っていれば削除して再試行
    const { data: list } = await supabase.auth.admin.listUsers();
    const existing = list?.users.find((u) => u.email === invite!.email);
    if (existing) {
      const profile = await prisma.user.findUnique({ where: { id: existing.id } });
      if (profile) {
        revalidatePath('/admin/advertisers');
        redirectWith(
          'このメールアドレスは既に有効なユーザーで使われています。User を削除してから再試行してください',
        );
      }
      await supabase.auth.admin.deleteUser(existing.id);
      const retry = await supabase.auth.admin.inviteUserByEmail(invite!.email, inviteOpts);
      error = retry.error;
    }
  }

  if (error) {
    revalidatePath('/admin/advertisers');
    redirectWith(humanReadableAuthError(error));
  }

  // 有効期限を7日延長
  await prisma.invite.update({
    where: { id: invite!.id },
    data: { expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) },
  });

  revalidatePath('/admin/advertisers');
  redirectWith(undefined, `${invite!.email} に招待を再送信しました`);
}

// ─────────────────────────────────────────────────────────────
// 招待のキャンセル
// ─────────────────────────────────────────────────────────────
//
// Invite + (stuck なら) Supabase user + メンバー不在なら Organization を削除。
// 承諾済みの招待は削除しない (既に本物のユーザーが居るため)。
export async function cancelInvite(inviteId: string) {
  await requireAdmin();
  const invite = await prisma.invite.findUnique({ where: { id: inviteId } });
  if (!invite) redirectWith('招待が見つかりません');
  if (invite!.acceptedAt) redirectWith('既に承諾済みの招待はキャンセルできません');

  const supabase = createAdminClient();
  const { data: userList } = await supabase.auth.admin.listUsers();
  const existing = userList?.users.find((u) => u.email === invite!.email);
  if (existing) {
    const profile = await prisma.user.findUnique({ where: { id: existing.id } });
    if (!profile) {
      await supabase.auth.admin.deleteUser(existing.id);
    }
  }

  await prisma.invite.delete({ where: { id: invite!.id } });

  const [remainingInvites, memberCount] = await Promise.all([
    prisma.invite.count({ where: { orgId: invite!.orgId, acceptedAt: null } }),
    prisma.user.count({ where: { orgId: invite!.orgId } }),
  ]);
  if (remainingInvites === 0 && memberCount === 0) {
    await prisma.organization.delete({ where: { id: invite!.orgId } });
  }

  revalidatePath('/admin/advertisers');
  redirectWith(undefined, `${invite!.email} の招待をキャンセルしました`);
}
