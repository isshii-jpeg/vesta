// グローバル管理者 (ADMIN) の 2段階認証。
//
// Supabase の MFA は TOTP しか持たずメールコードを扱えないため、アプリ側で実装する。
// 「2段階認証を通過した」状態は Supabase セッションの session_id (JWT claim) 単位で
// MfaVerifiedSession に記録する。cookie を別に発行しないので、パスワードだけで作った
// セッションをどう細工しても管理画面には入れない。
//
// 方式:
// - EMAIL: ログインのたびにアカウントのメールアドレスへ 6 桁コードを送る
// - TOTP : 認証アプリの 6 桁コード (lib/totp.ts)
//
// 認証アプリの登録には、メールで送ったコードの確認も同時に求める (メール送信が設定済みの場合)。
// パスワードを盗んだ第三者が先回りして自分の認証アプリを登録するのを防ぐため。
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import type { UserRole } from '@prisma/client';
import { prisma } from './prisma';
import { isEmailConfigured, sendEmail } from './email';

// 2段階認証を通過したセッションの有効期間。過ぎたら再度コードを求める。
const VERIFIED_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const EMAIL_CODE_TTL_MS = 10 * 60 * 1000;
const EMAIL_CODE_RESEND_COOLDOWN_MS = 60 * 1000;
const EMAIL_CODE_MAX_ATTEMPTS = 5;
// コード誤りが続いたらしばらくロックする (総当たり対策)
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MS = 15 * 60 * 1000;

export function isMfaRequired(role: UserRole): boolean {
  return role === 'ADMIN';
}

// メール方式は送信手段が無いと使えない (Gmail / Resend とも未設定の環境)
export function isEmailMfaAvailable(): boolean {
  return isEmailConfigured();
}

// Supabase の access token (JWT) から session_id を取り出す。
// 呼び出し側で supabase.auth.getUser() による検証を済ませてから使うこと。
export function sessionIdFromAccessToken(accessToken: string): string | null {
  const payload = accessToken.split('.')[1];
  if (!payload) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      session_id?: unknown;
    };
    return typeof claims.session_id === 'string' ? claims.session_id : null;
  } catch {
    return null;
  }
}

export async function isMfaSessionVerified(userId: string, sessionId: string): Promise<boolean> {
  const row = await prisma.mfaVerifiedSession.findUnique({ where: { sessionId } });
  return !!row && row.userId === userId && row.expiresAt > new Date();
}

export async function markMfaSessionVerified(userId: string, sessionId: string): Promise<void> {
  const expiresAt = new Date(Date.now() + VERIFIED_SESSION_TTL_MS);
  await prisma.mfaVerifiedSession.upsert({
    where: { sessionId },
    create: { sessionId, userId, expiresAt },
    update: { userId, expiresAt, verifiedAt: new Date() },
  });
  // ついでに期限切れの行を掃除
  await prisma.mfaVerifiedSession.deleteMany({
    where: { userId, expiresAt: { lt: new Date() } },
  });
}

export async function clearMfaSession(sessionId: string): Promise<void> {
  await prisma.mfaVerifiedSession.deleteMany({ where: { sessionId } });
}

// ─────────────────────────────────────────────────────────────
// 失敗回数ロック
// ─────────────────────────────────────────────────────────────

export async function mfaLockMessage(userId: string): Promise<string | null> {
  const u = await prisma.user.findUnique({
    where: { id: userId },
    select: { mfaLockedUntil: true },
  });
  if (u?.mfaLockedUntil && u.mfaLockedUntil > new Date()) {
    const mins = Math.ceil((u.mfaLockedUntil.getTime() - Date.now()) / 60000);
    return `コードの誤りが続いたためロックしています。${mins} 分後に再試行してください`;
  }
  return null;
}

export async function recordMfaFailure(userId: string): Promise<void> {
  const u = await prisma.user.update({
    where: { id: userId },
    data: { mfaFailedAttempts: { increment: 1 } },
    select: { mfaFailedAttempts: true },
  });
  if (u.mfaFailedAttempts >= MAX_FAILED_ATTEMPTS) {
    await prisma.user.update({
      where: { id: userId },
      data: { mfaFailedAttempts: 0, mfaLockedUntil: new Date(Date.now() + LOCK_MS) },
    });
  }
}

export async function resetMfaFailures(userId: string): Promise<void> {
  await prisma.user.update({
    where: { id: userId },
    data: { mfaFailedAttempts: 0, mfaLockedUntil: null },
  });
}

// ─────────────────────────────────────────────────────────────
// メールコード
// ─────────────────────────────────────────────────────────────

function hashEmailCode(userId: string, code: string): string {
  return createHash('sha256').update(`${userId}:${code}`).digest('hex');
}

export async function sendMfaEmailCode(
  userId: string,
  email: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!isEmailMfaAvailable()) {
    return { ok: false, error: 'メール送信が設定されていません (Gmail または Resend)' };
  }
  const last = await prisma.mfaEmailCode.findFirst({
    where: { userId },
    orderBy: { createdAt: 'desc' },
  });
  if (last && Date.now() - last.createdAt.getTime() < EMAIL_CODE_RESEND_COOLDOWN_MS) {
    return { ok: false, error: 'コードは 1 分に 1 回まで送信できます。少し待ってから再送してください' };
  }

  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  // 古い未使用コードは無効にして、最新の 1 通だけ有効にする
  await prisma.mfaEmailCode.updateMany({
    where: { userId, consumedAt: null },
    data: { consumedAt: new Date() },
  });
  await prisma.mfaEmailCode.create({
    data: {
      userId,
      codeHash: hashEmailCode(userId, code),
      expiresAt: new Date(Date.now() + EMAIL_CODE_TTL_MS),
    },
  });

  const result = await sendEmail({
    to: [email],
    subject: `MatchUp 確認コード: ${code}`,
    text: `MatchUp 管理画面の確認コードは ${code} です。\n10 分以内に入力してください。\n\nこのメールに心当たりがない場合、パスワードが第三者に知られている可能性があります。すぐにパスワードを変更してください。`,
    html: `<p>MatchUp 管理画面の確認コードは</p><p style="font-size:28px;font-weight:bold;letter-spacing:4px">${code}</p><p>10 分以内に入力してください。</p><p style="color:#666;font-size:12px">このメールに心当たりがない場合、パスワードが第三者に知られている可能性があります。すぐにパスワードを変更してください。</p>`,
  });
  if (!result.ok) {
    return {
      ok: false,
      error: result.skipped ? result.reason : `メール送信に失敗しました: ${result.error}`,
    };
  }
  return { ok: true };
}

// 最新の有効なメールコードと照合する。一致したら使用済みにする。
export async function consumeMfaEmailCode(userId: string, code: string): Promise<boolean> {
  if (!/^\d{6}$/.test(code)) return false;
  const row = await prisma.mfaEmailCode.findFirst({
    where: { userId, consumedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: 'desc' },
  });
  if (!row || row.attempts >= EMAIL_CODE_MAX_ATTEMPTS) return false;

  const ok = timingSafeEqual(
    Buffer.from(row.codeHash, 'hex'),
    Buffer.from(hashEmailCode(userId, code), 'hex'),
  );
  await prisma.mfaEmailCode.update({
    where: { id: row.id },
    data: ok ? { consumedAt: new Date() } : { attempts: { increment: 1 } },
  });
  return ok;
}
