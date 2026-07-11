'use server';

// チームメンバー (EDITOR) の招待・担当端末更新・削除を扱う server actions。
//
// 招待は管理者招待 (admin/admins/actions.ts) と同じ方式: Supabase Auth に
// パスワード自動生成でユーザーを作って、Prisma 側にも User レコードを残す。
// 初期パスワードは UI で 1 度だけ表示。

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireLocalAdminOrAbove } from '@/lib/auth';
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

function redirectWithQs(qs: Record<string, string>) {
  const params = new URLSearchParams(qs);
  redirect(`/admin/team?${params.toString()}`);
}

const CreateSchema = z.object({
  email: z.string().email(),
  // 担当端末 id 配列 (FormData.getAll で配列に)
  playerIds: z.array(z.string().min(1)),
});

export async function inviteEditor(formData: FormData) {
  const me = await requireLocalAdminOrAbove();
  const parsed = CreateSchema.safeParse({
    email: formData.get('email'),
    playerIds: formData.getAll('playerIds').map((v) => String(v)),
  });
  if (!parsed.success) redirectWithQs({ error: '入力内容を確認してください' });
  const { email, playerIds } = parsed.data!;

  if (playerIds.length === 0) {
    redirectWithQs({ error: '担当する端末を1つ以上選択してください' });
  }

  // 既存ユーザー重複チェック
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) redirectWithQs({ error: 'このメールアドレスは既に登録されています' });

  // 担当端末: 招待元が所有しているもの (ADMIN は何でも、LOCAL_ADMIN は自分のみ)
  const allowedPlayers = await prisma.player.findMany({
    where:
      me.role === 'ADMIN'
        ? { id: { in: playerIds } }
        : { id: { in: playerIds }, createdById: me.id },
    select: { id: true },
  });
  if (allowedPlayers.length !== playerIds.length) {
    redirectWithQs({ error: '担当端末の中に閲覧権限の無いものがあります' });
  }

  const adminOrg = await prisma.organization.findFirst({ where: { type: 'ADMIN' } });
  if (!adminOrg) redirectWithQs({ error: '管理者組織が存在しません' });

  // Supabase Auth user 重複チェック
  const supabase = createAdminClient();
  const { data: list } = await supabase.auth.admin.listUsers();
  const supaExisting = list?.users.find((u) => u.email === email);
  if (supaExisting) {
    redirectWithQs({
      error:
        'このメールアドレスは Supabase 側に残っています。Supabase ダッシュボード Auth → Users から削除してから再試行してください',
    });
  }

  const password = generateRandomPassword(16);
  const result = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { orgId: adminOrg!.id, role: 'EDITOR', parentAdminId: me.id },
  });
  if (result.error || !result.data?.user) {
    redirectWithQs({ error: humanReadable(result.error ?? { message: 'unknown' }) });
  }

  const editorId = result.data!.user!.id;
  await prisma.user.create({
    data: {
      id: editorId,
      email,
      orgId: adminOrg!.id,
      role: 'EDITOR',
      parentAdminId: me.id,
    },
  });
  await prisma.editorPlayer.createMany({
    data: allowedPlayers.map((p) => ({
      editorUserId: editorId,
      playerId: p.id,
      invitedById: me.id,
    })),
  });
  await audit({
    user: me,
    action: 'ADVERTISER_INVITED',
    targetKind: 'user',
    targetId: editorId,
    meta: { kind: 'editor_invite', email, playerCount: allowedPlayers.length },
  });

  revalidatePath('/admin/team');
  redirectWithQs({ pw: password, pwEmail: email });
}

// 担当端末の更新
export async function updateEditorPlayers(editorUserId: string, formData: FormData) {
  const me = await requireLocalAdminOrAbove();
  const targetIds = formData.getAll('playerIds').map((v) => String(v));

  // 編集対象が自分の管轄下の EDITOR かを確認 (ADMIN は誰でも、LOCAL_ADMIN は自分の子だけ)
  const editor = await prisma.user.findUnique({
    where: { id: editorUserId },
    select: { role: true, parentAdminId: true },
  });
  if (!editor || editor.role !== 'EDITOR') {
    redirectWithQs({ error: '対象ユーザーが見つかりません' });
  }
  if (me.role !== 'ADMIN' && editor!.parentAdminId !== me.id) {
    redirectWithQs({ error: '対象の店舗管理者を操作する権限がありません' });
  }

  // 渡された Player id がすべて me の管轄であることを検証
  const allowedPlayers = await prisma.player.findMany({
    where:
      me.role === 'ADMIN'
        ? { id: { in: targetIds } }
        : { id: { in: targetIds }, createdById: me.id },
    select: { id: true },
  });
  if (allowedPlayers.length !== targetIds.length) {
    redirectWithQs({ error: '担当端末の中に閲覧権限の無いものがあります' });
  }

  // 一旦全部消して再作成 (差分計算より単純)
  await prisma.$transaction([
    prisma.editorPlayer.deleteMany({ where: { editorUserId } }),
    prisma.editorPlayer.createMany({
      data: allowedPlayers.map((p) => ({
        editorUserId,
        playerId: p.id,
        invitedById: me.id,
      })),
    }),
  ]);

  revalidatePath('/admin/team');
  redirectWithQs({ ok: '担当端末を更新しました' });
}

// 店舗管理者の削除
export async function removeEditor(editorUserId: string) {
  const me = await requireLocalAdminOrAbove();
  const editor = await prisma.user.findUnique({
    where: { id: editorUserId },
    select: { role: true, parentAdminId: true, email: true },
  });
  if (!editor || editor.role !== 'EDITOR') {
    redirectWithQs({ error: '対象ユーザーが見つかりません' });
  }
  if (me.role !== 'ADMIN' && editor!.parentAdminId !== me.id) {
    redirectWithQs({ error: '対象の店舗管理者を削除する権限がありません' });
  }

  try {
    const supabase = createAdminClient();
    await supabase.auth.admin.deleteUser(editorUserId);
    await prisma.user.delete({ where: { id: editorUserId } });
  } catch (e) {
    redirectWithQs({
      error: '削除に失敗しました (この店舗管理者が作成した素材がある場合は先にそれらを削除してください)',
    });
  }
  revalidatePath('/admin/team');
  redirectWithQs({ ok: '店舗管理者を削除しました' });
}
