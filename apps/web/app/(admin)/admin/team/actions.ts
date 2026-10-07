'use server';

// チームメンバー (EDITOR = 店舗管理者) の作成・担当端末更新・パスワード再設定・削除を
// 扱う server actions。
//
// アカウントは「ログインID + パスワード」を管理者が指定して作成する。
// Supabase Auth はメール前提のため、ID から合成メール (lib/store-login.ts) を
// 生成して登録する。この宛先にメールが送られることはない。

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireLocalAdminOrAbove } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { createAdminClient } from '@/lib/supabase/admin';
import { LOGIN_ID_PATTERN, storeLoginEmail } from '@/lib/store-login';
import { audit } from '@/lib/audit';
import { enqueueConfigRefreshForPlayers } from '@/lib/player-refresh';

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

// パスワードは管理者が決めて店舗に共有する。Supabase のデフォルト最小長 (6) より厳しめ。
const PasswordSchema = z.string().min(8, 'パスワードは8文字以上').max(72);

const CreateSchema = z.object({
  loginId: z
    .string()
    .transform((v) => v.trim().toLowerCase())
    .pipe(z.string().regex(LOGIN_ID_PATTERN)),
  password: PasswordSchema,
  // 担当端末 id 配列 (FormData.getAll で配列に)
  playerIds: z.array(z.string().min(1)),
});

export async function inviteEditor(formData: FormData) {
  const me = await requireLocalAdminOrAbove();
  const parsed = CreateSchema.safeParse({
    loginId: formData.get('loginId'),
    password: formData.get('password'),
    playerIds: formData.getAll('playerIds').map((v) => String(v)),
  });
  if (!parsed.success) {
    redirectWithQs({
      error:
        '入力内容を確認してください (ID は英小文字/数字/ハイフン 3〜30 文字、パスワードは 8 文字以上)',
    });
  }
  const { loginId, password, playerIds } = parsed.data!;
  const email = storeLoginEmail(loginId);

  if (playerIds.length === 0) {
    redirectWithQs({ error: '担当する端末を1つ以上選択してください' });
  }

  // 既存ユーザー重複チェック
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) redirectWithQs({ error: `ログインID「${loginId}」は既に使われています` });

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
        'このログインIDは Supabase 側に残っています。Supabase ダッシュボード Auth → Users から削除してから再試行してください',
    });
  }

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
  // User 作成と担当割当を同一トランザクションに (途中失敗で「0 台担当」が残るのを防ぐ)
  await prisma.$transaction([
    prisma.user.create({
      data: {
        id: editorId,
        email,
        orgId: adminOrg!.id,
        role: 'EDITOR',
        parentAdminId: me.id,
      },
    }),
    prisma.editorPlayer.createMany({
      data: allowedPlayers.map((p) => ({
        editorUserId: editorId,
        playerId: p.id,
        invitedById: me.id,
      })),
    }),
  ]);
  await audit({
    user: me,
    action: 'ADVERTISER_INVITED',
    targetKind: 'user',
    targetId: editorId,
    meta: { kind: 'editor_invite', email, playerCount: allowedPlayers.length },
  });

  revalidatePath('/admin/team');
  redirectWithQs({ ok: `店舗管理者「${loginId}」を作成しました。ID とパスワードを店舗に伝えてください` });
}

// パスワード再設定 (ローカル管理者が自分の管轄下の店舗管理者に対して実行)
export async function resetEditorPassword(editorUserId: string, formData: FormData) {
  const me = await requireLocalAdminOrAbove();
  const parsed = PasswordSchema.safeParse(formData.get('password'));
  if (!parsed.success) redirectWithQs({ error: 'パスワードは 8 文字以上で入力してください' });

  const editor = await prisma.user.findUnique({
    where: { id: editorUserId },
    select: { role: true, parentAdminId: true, email: true },
  });
  if (!editor || editor.role !== 'EDITOR') {
    redirectWithQs({ error: '対象ユーザーが見つかりません' });
  }
  if (me.role !== 'ADMIN' && editor!.parentAdminId !== me.id) {
    redirectWithQs({ error: '対象の店舗管理者を操作する権限がありません' });
  }

  const supabase = createAdminClient();
  const { error } = await supabase.auth.admin.updateUserById(editorUserId, {
    password: parsed.data!,
  });
  if (error) redirectWithQs({ error: `パスワード再設定に失敗しました: ${error.message}` });

  await audit({
    user: me,
    action: 'ADVERTISER_INVITED',
    targetKind: 'user',
    targetId: editorUserId,
    meta: { kind: 'editor_password_reset', email: editor!.email },
  });
  revalidatePath('/admin/team');
  redirectWithQs({ ok: 'パスワードを再設定しました。新しいパスワードを店舗に伝えてください' });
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

  // 自分のスコープ内の割当だけを入れ替える。スコープ外 (他の管理者が作成した端末) の
  // 既存割当は画面のチェックボックスに出ていないため、消してはいけない。
  // (以前は全削除→再作成だったため、ローカル管理者が保存するとグローバル管理者が
  //  割り当てた端末の担当が silent に消えていた)
  const scopedPlayerFilter = me.role === 'ADMIN' ? {} : { player: { createdById: me.id } };
  const before = await prisma.editorPlayer.findMany({
    where: { editorUserId, ...scopedPlayerFilter },
    select: { playerId: true },
  });
  await prisma.$transaction([
    prisma.editorPlayer.deleteMany({ where: { editorUserId, ...scopedPlayerFilter } }),
    prisma.editorPlayer.createMany({
      data: allowedPlayers.map((p) => ({
        editorUserId,
        playerId: p.id,
        invitedById: me.id,
      })),
    }),
  ]);
  // 担当の店舗管理者が変わると「自社コンテンツのみ」契約による広告挿入の除外も変わりうる
  const after = new Set(allowedPlayers.map((p) => p.id));
  const changed = [
    ...before.filter((b) => !after.has(b.playerId)).map((b) => b.playerId),
    ...[...after].filter((id) => !before.some((b) => b.playerId === id)),
  ];
  await enqueueConfigRefreshForPlayers(changed, me);

  revalidatePath('/admin/team');
  revalidatePath('/admin/ad-insertion');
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
