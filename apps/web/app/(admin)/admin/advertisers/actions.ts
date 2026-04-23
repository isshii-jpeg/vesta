'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { createAdminClient } from '@/lib/supabase/admin';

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
    throw new Error(`招待メール送信失敗: ${error.message}`);
  }

  revalidatePath('/admin/advertisers');
  redirect('/admin/advertisers');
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
export async function resendInvite(inviteId: string) {
  await requireAdmin();
  const invite = await prisma.invite.findUnique({ where: { id: inviteId } });
  if (!invite) throw new Error('招待が見つかりません');
  if (invite.acceptedAt) throw new Error('この招待は既に承諾されています');

  const supabase = createAdminClient();

  // 既存 Supabase user の stuck 状態を検知
  const { data: userList, error: listErr } = await supabase.auth.admin.listUsers();
  if (listErr) throw new Error(`Supabase user 一覧取得失敗: ${listErr.message}`);
  const existing = userList?.users.find((u) => u.email === invite.email);

  if (existing) {
    const profile = await prisma.user.findUnique({ where: { id: existing.id } });
    if (profile) {
      throw new Error(
        'このメールアドレスは既にプロファイル作成済です。該当 User を削除してから再試行してください。',
      );
    }
    // profile なし = パスワード未設定で stuck している → 削除して仕切り直し
    const { error: delErr } = await supabase.auth.admin.deleteUser(existing.id);
    if (delErr) throw new Error(`stuck user 削除失敗: ${delErr.message}`);
  }

  // 有効期限を7日延長
  await prisma.invite.update({
    where: { id: invite.id },
    data: { expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) },
  });

  // 新しい招待メールを発行
  const origin = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3001';
  const { error } = await supabase.auth.admin.inviteUserByEmail(invite.email, {
    data: { orgId: invite.orgId, role: invite.role },
    redirectTo: `${origin}/auth/callback?next=/auth/update-password`,
  });
  if (error) throw new Error(`再送信失敗: ${error.message}`);

  revalidatePath('/admin/advertisers');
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
  if (!invite) throw new Error('招待が見つかりません');
  if (invite.acceptedAt) throw new Error('既に承諾済みの招待はキャンセルできません');

  const supabase = createAdminClient();
  const { data: userList } = await supabase.auth.admin.listUsers();
  const existing = userList?.users.find((u) => u.email === invite.email);
  if (existing) {
    const profile = await prisma.user.findUnique({ where: { id: existing.id } });
    if (!profile) {
      // stuck user なら削除
      await supabase.auth.admin.deleteUser(existing.id);
    }
  }

  await prisma.invite.delete({ where: { id: invite.id } });

  // 当該 org に他の未承諾招待もユーザーも無ければ org も削除
  const [remainingInvites, memberCount] = await Promise.all([
    prisma.invite.count({ where: { orgId: invite.orgId, acceptedAt: null } }),
    prisma.user.count({ where: { orgId: invite.orgId } }),
  ]);
  if (remainingInvites === 0 && memberCount === 0) {
    await prisma.organization.delete({ where: { id: invite.orgId } });
  }

  revalidatePath('/admin/advertisers');
}
