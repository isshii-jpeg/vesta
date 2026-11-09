// 店舗管理者 (EDITOR) の作成・担当端末更新・パスワード再設定・削除の処理本体。
//
// 管理画面のサーバアクション (app/(admin)/admin/team/actions.ts) と管理 API の op
// (./team.ts) が共有する。ここでは require*() / redirect() を呼ばない。
// 失敗は TeamOpError (画面に出すメッセージ付き) を投げ、呼び出し側が
// 画面ならクエリ文字列に、API なら 400 に変換する。
//
// 権限: ADMIN は全店舗管理者・全端末を操作できる。LOCAL_ADMIN は自分の子の
// 店舗管理者と、自分が作成した端末だけ。

import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { AuthedUser } from '../auth';
import { prisma } from '../prisma';
import { createAdminClient } from '../supabase/admin';
import { LOGIN_ID_PATTERN, displayLoginName, storeLoginEmail } from '../store-login';
import { audit } from '../audit';
import { enqueueConfigRefreshForPlayers } from '../player-refresh';

export class TeamOpError extends Error {}

function fail(message: string): never {
  throw new TeamOpError(message);
}

type SupabaseAuthError = { message: string; code?: string; status?: number };
function humanReadable(e: SupabaseAuthError): string {
  if (e.code === 'over_email_send_rate_limit') return 'Supabase メール送信レート制限';
  if (e.code === 'email_exists' || e.code === 'user_already_exists')
    return 'このメールアドレスは既に Supabase に存在します';
  return `${e.code ?? 'unknown'}: ${e.message}`;
}

// パスワードは管理者が決めて店舗に共有する。Supabase のデフォルト最小長 (6) より厳しめ。
export const PasswordSchema = z.string().min(8, 'パスワードは8文字以上').max(72);

const CreateSchema = z.object({
  loginId: z
    .string()
    .transform((v) => v.trim().toLowerCase())
    .pipe(z.string().regex(LOGIN_ID_PATTERN)),
  password: PasswordSchema,
  playerIds: z.array(z.string().min(1)),
});

// 紛らわしい文字 (0/O, 1/l/I) を除いた 12 文字
export function generateStorePassword(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(12);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

function scopedPlayerWhere(me: AuthedUser, ids: string[]) {
  return me.role === 'ADMIN'
    ? { id: { in: ids } }
    : { id: { in: ids }, createdById: me.id };
}

async function loadManagedEditor(me: AuthedUser, editorUserId: string, verb: string) {
  const editor = await prisma.user.findUnique({
    where: { id: editorUserId },
    select: { role: true, parentAdminId: true, email: true },
  });
  if (!editor || editor.role !== 'EDITOR') fail('対象ユーザーが見つかりません');
  if (me.role !== 'ADMIN' && editor.parentAdminId !== me.id) {
    fail(`対象の店舗管理者を${verb}する権限がありません`);
  }
  return editor;
}

// ─── 一覧 ────────────────────────────────────────────────────

export async function listEditors(me: AuthedUser, opts: { parentAdminId?: string } = {}) {
  const editors = await prisma.user.findMany({
    where: {
      role: 'EDITOR',
      ...(me.role === 'ADMIN' ? {} : { parentAdminId: me.id }),
      ...(opts.parentAdminId ? { parentAdminId: opts.parentAdminId } : {}),
    },
    include: {
      editorAssignments: { select: { player: { select: { id: true, name: true, location: true } } } },
      parentAdmin: { select: { id: true, email: true, role: true, org: { select: { name: true } } } },
    },
    orderBy: { createdAt: 'asc' },
  });
  return editors.map((e) => ({
    id: e.id,
    loginId: displayLoginName(e.email),
    email: e.email,
    adFreeContract: e.adFreeContract,
    createdAt: e.createdAt.toISOString(),
    parentAdmin: e.parentAdmin
      ? {
          id: e.parentAdmin.id,
          email: e.parentAdmin.email,
          role: e.parentAdmin.role,
          orgName: e.parentAdmin.org.name,
        }
      : null,
    players: e.editorAssignments.map((a) => a.player),
  }));
}

// ─── 作成 ────────────────────────────────────────────────────

export type InviteEditorInput = {
  loginId: unknown;
  password: unknown;
  playerIds: unknown;
  // 所属させるローカル管理者。ADMIN だけが指定できる。未指定なら実行者自身の子になる (画面と同じ)
  parentAdminId?: string | null;
};

export async function inviteEditorCore(me: AuthedUser, input: InviteEditorInput) {
  const parsed = CreateSchema.safeParse({
    loginId: input.loginId,
    password: input.password,
    playerIds: input.playerIds,
  });
  if (!parsed.success) {
    fail(
      '入力内容を確認してください (ID は英小文字/数字/ハイフン 3〜30 文字、パスワードは 8 文字以上)',
    );
  }
  const { loginId, password, playerIds } = parsed.data;
  const email = storeLoginEmail(loginId);

  if (playerIds.length === 0) fail('担当する端末を1つ以上選択してください');

  // 所属先 (親) の決定
  let parentId = me.id;
  if (input.parentAdminId && input.parentAdminId !== me.id) {
    if (me.role !== 'ADMIN') fail('所属先のローカル管理者を指定できるのはグローバル管理者だけです');
    const parent = await prisma.user.findUnique({
      where: { id: input.parentAdminId },
      select: { role: true },
    });
    if (!parent || parent.role !== 'LOCAL_ADMIN') fail('所属先のローカル管理者が見つかりません');
    parentId = input.parentAdminId;
  }

  // 既存ユーザー重複チェック
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) fail(`ログインID「${loginId}」は既に使われています`);

  // 担当端末: 招待元が所有しているもの (ADMIN は何でも、LOCAL_ADMIN は自分のみ)
  const allowedPlayers = await prisma.player.findMany({
    where: scopedPlayerWhere(me, playerIds),
    select: { id: true, createdById: true },
  });
  if (allowedPlayers.length !== playerIds.length) {
    fail('担当端末の中に閲覧権限の無いものがあります');
  }

  const adminOrg = await prisma.organization.findFirst({ where: { type: 'ADMIN' } });
  if (!adminOrg) fail('管理者組織が存在しません');

  // Supabase Auth user 重複チェック
  const supabase = createAdminClient();
  const { data: list } = await supabase.auth.admin.listUsers();
  const supaExisting = list?.users.find((u) => u.email === email);
  if (supaExisting) {
    fail(
      'このログインIDは Supabase 側に残っています。Supabase ダッシュボード Auth → Users から削除してから再試行してください',
    );
  }

  const result = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { orgId: adminOrg.id, role: 'EDITOR', parentAdminId: parentId },
  });
  if (result.error || !result.data?.user) {
    fail(humanReadable(result.error ?? { message: 'unknown' }));
  }

  const editorId = result.data.user.id;
  // User 作成と担当割当を同一トランザクションに (途中失敗で「0 台担当」が残るのを防ぐ)
  await prisma.$transaction([
    prisma.user.create({
      data: {
        id: editorId,
        email,
        orgId: adminOrg.id,
        role: 'EDITOR',
        parentAdminId: parentId,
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
    meta: {
      kind: 'editor_invite',
      email,
      playerCount: allowedPlayers.length,
      ...(parentId !== me.id ? { parentAdminId: parentId } : {}),
    },
  });

  return {
    editorId,
    loginId,
    parentAdminId: parentId,
    playerIds: allowedPlayers.map((p) => p.id),
    // 所属先ローカル管理者が作成した端末ではないもの (そのローカル管理者の画面ではチェック欄に出ない)
    playerIdsOutsideParent:
      parentId !== me.id
        ? allowedPlayers.filter((p) => p.createdById !== parentId).map((p) => p.id)
        : [],
    message: `店舗管理者「${loginId}」を作成しました。ID とパスワードを店舗に伝えてください`,
  };
}

// ─── パスワード再設定 ────────────────────────────────────────

export async function resetEditorPasswordCore(
  me: AuthedUser,
  editorUserId: string,
  passwordRaw: unknown,
) {
  const parsed = PasswordSchema.safeParse(passwordRaw);
  if (!parsed.success) fail('パスワードは 8 文字以上で入力してください');

  const editor = await loadManagedEditor(me, editorUserId, '操作');

  const supabase = createAdminClient();
  const { error } = await supabase.auth.admin.updateUserById(editorUserId, {
    password: parsed.data,
  });
  if (error) fail(`パスワード再設定に失敗しました: ${error.message}`);

  await audit({
    user: me,
    action: 'ADVERTISER_INVITED',
    targetKind: 'user',
    targetId: editorUserId,
    meta: { kind: 'editor_password_reset', email: editor.email },
  });
  return {
    loginId: displayLoginName(editor.email),
    message: 'パスワードを再設定しました。新しいパスワードを店舗に伝えてください',
  };
}

// ─── 担当端末の更新 ──────────────────────────────────────────

export async function updateEditorPlayersCore(
  me: AuthedUser,
  editorUserId: string,
  targetIds: string[],
) {
  // 編集対象が自分の管轄下の EDITOR かを確認 (ADMIN は誰でも、LOCAL_ADMIN は自分の子だけ)
  await loadManagedEditor(me, editorUserId, '操作');

  // 渡された Player id がすべて me の管轄であることを検証
  const allowedPlayers = await prisma.player.findMany({
    where: scopedPlayerWhere(me, targetIds),
    select: { id: true },
  });
  if (allowedPlayers.length !== targetIds.length) {
    fail('担当端末の中に閲覧権限の無いものがあります');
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
  const added = [...after].filter((id) => !before.some((b) => b.playerId === id));
  const removed = before.filter((b) => !after.has(b.playerId)).map((b) => b.playerId);
  await enqueueConfigRefreshForPlayers([...removed, ...added], me);

  return { playerIds: [...after], added, removed, message: '担当端末を更新しました' };
}

// ─── 削除 ────────────────────────────────────────────────────

export async function removeEditorCore(me: AuthedUser, editorUserId: string) {
  const editor = await loadManagedEditor(me, editorUserId, '削除');
  try {
    const supabase = createAdminClient();
    await supabase.auth.admin.deleteUser(editorUserId);
    await prisma.user.delete({ where: { id: editorUserId } });
  } catch {
    fail('削除に失敗しました (この店舗管理者が作成した素材がある場合は先にそれらを削除してください)');
  }
  return { loginId: displayLoginName(editor.email), message: '店舗管理者を削除しました' };
}
