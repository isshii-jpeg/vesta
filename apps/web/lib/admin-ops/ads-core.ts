// 広告審査 / ルールセット / 広告主 / 「自社コンテンツのみ」契約 の処理本体。
//
// 管理画面のサーバアクション (app/(admin)/admin/{ads,rulesets,advertisers,ad-insertion}/actions.ts) と
// 管理 API の op (./ads.ts) の両方から呼ぶ。ここでは require*() / redirect() / revalidatePath() を呼ばない
// (権限確認と画面遷移は呼び出し側の役目)。
//
// 失敗の伝え方:
// - 画面側でも throw していたもの → ふつうの Error
// - 画面側では ?error=... 付きでリダイレクトしていたもの → AdminFlowError
//   (サーバアクションは catch してリダイレクトに変換、API ではそのまま 400 になる)

import { prisma } from '../prisma';
import { audit } from '../audit';
import { createAdminClient } from '../supabase/admin';
import { enqueueConfigRefreshForPlayers } from '../player-refresh';
import { displayLoginName } from '../store-login';
import type { AuthedUser } from '../auth';

export class AdminFlowError extends Error {
  // true: 画面側で失敗時にも revalidatePath していたケース
  readonly revalidate: boolean;
  constructor(message: string, opts?: { revalidate?: boolean }) {
    super(message);
    this.name = 'AdminFlowError';
    this.revalidate = opts?.revalidate ?? false;
  }
}

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// ─────────────────────────────────────────────────────────────
// 広告審査
// ─────────────────────────────────────────────────────────────

export async function approveAdCore(user: AuthedUser, adId: string) {
  return prisma.ad.update({
    where: { id: adId },
    data: {
      status: 'APPROVED',
      reviewedById: user.id,
      reviewedAt: new Date(),
      rejectionReason: null,
    },
    select: { id: true, title: true, status: true },
  });
}

export async function rejectAdCore(user: AuthedUser, input: { adId: string; reason: string }) {
  return prisma.ad.update({
    where: { id: input.adId },
    data: {
      status: 'REJECTED',
      reviewedById: user.id,
      reviewedAt: new Date(),
      rejectionReason: input.reason,
    },
    select: { id: true, title: true, status: true, rejectionReason: true },
  });
}

// ─────────────────────────────────────────────────────────────
// ルールセット
// ─────────────────────────────────────────────────────────────

export async function createRulesetCore(_user: AuthedUser, input: { name: string }) {
  return prisma.ruleset.create({
    data: { name: input.name, dslJson: { type: 'always' } },
    select: { id: true, name: true, dslJson: true },
  });
}

export async function deleteRulesetCore(_user: AuthedUser, rulesetId: string) {
  const unassigned = await prisma.player.updateMany({
    where: { assignedRulesetId: rulesetId },
    data: { assignedRulesetId: null },
  });
  await prisma.ruleset.delete({ where: { id: rulesetId } });
  return { unassignedPlayers: unassigned.count };
}

// DSL 文字列を検証して保存する。画面の textarea も API も同じ検証を通す。
export function parseDslText(raw: string): object {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('DSL は有効な JSON にしてください');
  }
  // ざっくり構造チェック (本格的なバリデーションは @matchup/ruleset-dsl でやる予定)
  if (!parsed || typeof parsed !== 'object' || !('type' in parsed)) {
    throw new Error('DSL の最上位は { "type": "..." } 形式にしてください');
  }
  return parsed as object;
}

export async function updateDslCore(_user: AuthedUser, rulesetId: string, dslText: string) {
  const dsl = parseDslText(dslText);
  await prisma.ruleset.update({ where: { id: rulesetId }, data: { dslJson: dsl } });
  return dsl;
}

export async function attachAdToRulesetCore(
  _user: AuthedUser,
  input: { rulesetId: string; adId: string; priority: number },
) {
  await prisma.rulesetAd.create({
    data: { rulesetId: input.rulesetId, adId: input.adId, priority: input.priority },
  });
}

export async function detachAdFromRulesetCore(
  _user: AuthedUser,
  input: { rulesetId: string; adId: string },
) {
  await prisma.rulesetAd.delete({
    where: { rulesetId_adId: { rulesetId: input.rulesetId, adId: input.adId } },
  });
}

// ─────────────────────────────────────────────────────────────
// 広告主
// ─────────────────────────────────────────────────────────────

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

function inviteRedirectTo(): string {
  const origin = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3001';
  return `${origin}/auth/callback?next=/auth/update-password`;
}

export async function inviteAdvertiserCore(
  user: AuthedUser,
  input: { email: string; orgName: string },
) {
  const existingUser = await prisma.user.findUnique({ where: { email: input.email } });
  if (existingUser) {
    throw new Error('このメールアドレスは既に登録されています');
  }

  // 1. 広告主組織を作成 (招待単位で1組織を新規作成)
  const org = await prisma.organization.create({
    data: { type: 'ADVERTISER', name: input.orgName },
  });

  // 2. 招待レコード (期限7日)
  const expiresAt = new Date(Date.now() + INVITE_TTL_MS);
  const invite = await prisma.invite.create({
    data: {
      email: input.email,
      orgId: org.id,
      role: 'ADVERTISER_ADMIN',
      invitedById: user.id,
      expiresAt,
    },
  });

  // 3. Supabase Auth に招待メール送信
  // metadata に orgId/role を含めておき、callback 時に User profile を作る
  const supabase = createAdminClient();
  const { error } = await supabase.auth.admin.inviteUserByEmail(input.email, {
    data: { orgId: org.id, role: 'ADVERTISER_ADMIN' },
    redirectTo: inviteRedirectTo(),
  });
  if (error) {
    // 整合性のため Org/Invite は残しておく (admin が再送できる)
    throw new AdminFlowError(humanReadableAuthError(error), { revalidate: true });
  }

  return {
    orgId: org.id,
    inviteId: invite.id,
    email: input.email,
    expiresAt,
    message: `${input.email} に招待を送信しました`,
  };
}

// ─────────────────────────────────────────────────────────────
// 直接作成 (メール招待なし)
// ─────────────────────────────────────────────────────────────
//
// レート制限回避用 / 開発時 / 広告主と直接やり取りして初期パスワードを手渡せる
// 場合の緊急避難的フロー。Supabase のメール送信を介さず、
// createUser で email_confirm=true にして即時ログイン可能なアカウントを作る。
export async function createAdvertiserDirectCore(
  _user: AuthedUser,
  input: { email: string; orgName: string; password: string },
) {
  const { email, orgName, password } = input;

  const existingProfile = await prisma.user.findUnique({ where: { email } });
  if (existingProfile) throw new AdminFlowError('このメールアドレスは既に登録されています');

  const supabase = createAdminClient();
  const { data: list } = await supabase.auth.admin.listUsers();
  const supaExisting = list?.users.find((u) => u.email === email);
  if (supaExisting) {
    throw new AdminFlowError(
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
    throw new AdminFlowError(humanReadableAuthError(createResult.error ?? { message: 'unknown' }));
  }

  await prisma.user.create({
    data: {
      id: newUser.id,
      email,
      orgId: org.id,
      role: 'ADVERTISER_ADMIN',
    },
  });

  return {
    orgId: org.id,
    userId: newUser.id,
    email,
    orgName,
    message: `${email} を作成しました (組織「${orgName}」)。初期パスワードを広告主に共有してください`,
  };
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
export async function resendInviteCore(_user: AuthedUser, inviteId: string) {
  const invite = await prisma.invite.findUnique({ where: { id: inviteId } });
  if (!invite) throw new AdminFlowError('招待が見つかりません');
  if (invite.acceptedAt) throw new AdminFlowError('この招待は既に承諾されています');

  const supabase = createAdminClient();

  // 先にメール送信を試す — rate limit 等に当たるなら副作用を出さずに戻る
  //   inviteUserByEmail は user が既に居れば "already registered" 系のエラーを返す。
  //   その場合だけ stuck user を削除して再試行する。
  const inviteOpts = {
    data: { orgId: invite.orgId, role: invite.role },
    redirectTo: inviteRedirectTo(),
  };

  let { error } = await supabase.auth.admin.inviteUserByEmail(invite.email, inviteOpts);

  if (error && (error.code === 'email_exists' || error.code === 'user_already_exists')) {
    // stuck user が残っていれば削除して再試行
    const { data: list } = await supabase.auth.admin.listUsers();
    const existing = list?.users.find((u) => u.email === invite.email);
    if (existing) {
      const profile = await prisma.user.findUnique({ where: { id: existing.id } });
      if (profile) {
        throw new AdminFlowError(
          'このメールアドレスは既に有効なユーザーで使われています。User を削除してから再試行してください',
          { revalidate: true },
        );
      }
      await supabase.auth.admin.deleteUser(existing.id);
      const retry = await supabase.auth.admin.inviteUserByEmail(invite.email, inviteOpts);
      error = retry.error;
    }
  }

  if (error) {
    throw new AdminFlowError(humanReadableAuthError(error), { revalidate: true });
  }

  // 有効期限を7日延長
  const expiresAt = new Date(Date.now() + INVITE_TTL_MS);
  await prisma.invite.update({ where: { id: invite.id }, data: { expiresAt } });

  return {
    inviteId: invite.id,
    email: invite.email,
    expiresAt,
    message: `${invite.email} に招待を再送信しました`,
  };
}

// ─────────────────────────────────────────────────────────────
// 招待のキャンセル
// ─────────────────────────────────────────────────────────────
//
// Invite + (stuck なら) Supabase user + メンバー不在なら Organization を削除。
// 承諾済みの招待は削除しない (既に本物のユーザーが居るため)。
export async function cancelInviteCore(_user: AuthedUser, inviteId: string) {
  const invite = await prisma.invite.findUnique({ where: { id: inviteId } });
  if (!invite) throw new AdminFlowError('招待が見つかりません');
  if (invite.acceptedAt) throw new AdminFlowError('既に承諾済みの招待はキャンセルできません');

  const supabase = createAdminClient();
  const { data: userList } = await supabase.auth.admin.listUsers();
  const existing = userList?.users.find((u) => u.email === invite.email);
  let deletedAuthUser = false;
  if (existing) {
    const profile = await prisma.user.findUnique({ where: { id: existing.id } });
    if (!profile) {
      await supabase.auth.admin.deleteUser(existing.id);
      deletedAuthUser = true;
    }
  }

  await prisma.invite.delete({ where: { id: invite.id } });

  const [remainingInvites, memberCount] = await Promise.all([
    prisma.invite.count({ where: { orgId: invite.orgId, acceptedAt: null } }),
    prisma.user.count({ where: { orgId: invite.orgId } }),
  ]);
  let deletedOrg = false;
  if (remainingInvites === 0 && memberCount === 0) {
    await prisma.organization.delete({ where: { id: invite.orgId } });
    deletedOrg = true;
  }

  return {
    inviteId: invite.id,
    email: invite.email,
    deletedAuthUser,
    deletedOrg,
    message: `${invite.email} の招待をキャンセルしました`,
  };
}

// ─────────────────────────────────────────────────────────────
// 「自社コンテンツのみ」契約 (運営広告の挿入対象から外す)
// ─────────────────────────────────────────────────────────────

export async function setAdFreeContractCore(
  user: AuthedUser,
  input: { userId: string; adFreeContract: boolean },
  opts?: { via?: 'admin-api' },
) {
  const { userId, adFreeContract: next } = input;
  const target = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, role: true, adFreeContract: true },
  });
  if (!target || (target.role !== 'LOCAL_ADMIN' && target.role !== 'EDITOR')) {
    throw new AdminFlowError('対象の管理者が見つかりません');
  }
  if (target.adFreeContract === next) {
    return {
      changed: false as const,
      email: target.email,
      adFreeContract: next,
      message: '変更はありません',
    };
  }

  await prisma.user.update({ where: { id: userId }, data: { adFreeContract: next } });
  await audit({
    user,
    action: 'AD_INSERTION_CHANGED',
    targetKind: 'user',
    targetId: userId,
    meta: {
      op: 'contract',
      ...(opts?.via ? { via: opts.via } : {}),
      email: target.email,
      before: target.adFreeContract,
      after: next,
    },
  });

  // ローカル管理者は作成/担当した端末、店舗管理者は割り当てられた端末
  const owned = await prisma.player.findMany({
    where:
      target.role === 'EDITOR'
        ? { editorAssignments: { some: { editorUserId: userId } } }
        : { createdById: userId },
    select: { id: true },
  });
  await enqueueConfigRefreshForPlayers(
    owned.map((p) => p.id),
    user,
  );

  return {
    changed: true as const,
    email: target.email,
    adFreeContract: next,
    affectedPlayers: owned.length,
    message: next
      ? `${displayLoginName(target.email)} を「自社コンテンツのみ」契約にしました (担当端末 ${owned.length} 台を挿入対象から除外)`
      : `${displayLoginName(target.email)} の「自社コンテンツのみ」契約を解除しました (担当端末 ${owned.length} 台が挿入対象)`,
  };
}
