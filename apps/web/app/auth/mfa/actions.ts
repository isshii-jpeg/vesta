'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import type { User as PrismaUser } from '@prisma/client';
import { getAuthState, type AuthedUser } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { audit } from '@/lib/audit';
import {
  consumeMfaEmailCode,
  isEmailMfaAvailable,
  markMfaSessionVerified,
  mfaLockMessage,
  recordMfaFailure,
  resetMfaFailures,
  sendMfaEmailCode,
} from '@/lib/mfa';
import { verifyTotp } from '@/lib/totp';

export type MfaFormState = { error?: string; info?: string };

// 2段階認証待ちのセッションだけを通す。済んでいれば管理画面へ、未ログインならログインへ。
async function requirePending(): Promise<{ profile: PrismaUser; sessionId: string }> {
  const state = await getAuthState();
  if (state.kind === 'ok') redirect('/admin');
  if (state.kind === 'none') redirect('/login');
  if (!state.sessionId) redirect('/login');
  return { profile: state.profile, sessionId: state.sessionId };
}

function auditUser(profile: PrismaUser): AuthedUser {
  return {
    id: profile.id,
    email: profile.email,
    role: profile.role,
    orgId: profile.orgId,
    orgName: '',
    parentAdminId: profile.parentAdminId,
  };
}

function normalizeCode(v: FormDataEntryValue | null): string {
  return String(v ?? '').replace(/[\s-]/g, '');
}

export async function sendEmailCode(): Promise<MfaFormState> {
  const { profile } = await requirePending();
  const locked = await mfaLockMessage(profile.id);
  if (locked) return { error: locked };
  const res = await sendMfaEmailCode(profile.id, profile.email);
  if (!res.ok) return { error: res.error };
  return { info: `${profile.email} に確認コードを送信しました (10 分間有効)` };
}

export async function verifyMfa(_prev: MfaFormState, formData: FormData): Promise<MfaFormState> {
  const { profile, sessionId } = await requirePending();
  const locked = await mfaLockMessage(profile.id);
  if (locked) return { error: locked };

  const emailCode = normalizeCode(formData.get('emailCode'));
  const totpCode = normalizeCode(formData.get('totpCode'));
  const user = auditUser(profile);

  let method: 'EMAIL' | 'TOTP';
  let ok = false;
  let error = 'コードが正しくないか、有効期限が切れています';

  if (profile.mfaMethod === 'EMAIL') {
    method = 'EMAIL';
    ok = await consumeMfaEmailCode(profile.id, emailCode);
  } else if (profile.mfaMethod === 'TOTP' && profile.mfaTotpSecret) {
    method = 'TOTP';
    const step = verifyTotp(profile.mfaTotpSecret, totpCode, profile.mfaTotpLastStep);
    ok = step != null;
    if (ok) {
      await prisma.user.update({ where: { id: profile.id }, data: { mfaTotpLastStep: step } });
    }
  } else {
    // 初回登録
    const chosen = formData.get('method');
    if (chosen === 'EMAIL') {
      method = 'EMAIL';
      if (!isEmailMfaAvailable()) return { error: 'メール送信が設定されていないため選べません' };
      ok = await consumeMfaEmailCode(profile.id, emailCode);
      if (ok) {
        await prisma.user.update({
          where: { id: profile.id },
          data: { mfaMethod: 'EMAIL', mfaEnrolledAt: new Date() },
        });
      }
    } else if (chosen === 'TOTP') {
      method = 'TOTP';
      const secret = profile.mfaTotpPendingSecret;
      if (!secret) return { error: 'QR コードを再読み込みしてください' };
      const step = verifyTotp(secret, totpCode, null);
      // メール送信が使える環境では、メールの受信確認も登録の条件にする
      // (パスワードだけ盗んだ第三者が自分の認証アプリを登録できないように)
      const emailOk = isEmailMfaAvailable()
        ? await consumeMfaEmailCode(profile.id, emailCode)
        : true;
      if (step == null) error = '認証アプリのコードが正しくありません';
      else if (!emailOk) error = 'メールの確認コードが正しくないか、有効期限が切れています';
      ok = step != null && emailOk;
      if (ok) {
        await prisma.user.update({
          where: { id: profile.id },
          data: {
            mfaMethod: 'TOTP',
            mfaTotpSecret: secret,
            mfaTotpPendingSecret: null,
            mfaTotpLastStep: step,
            mfaEnrolledAt: new Date(),
          },
        });
      }
    } else {
      return { error: '方式を選んでください' };
    }
    if (ok) {
      await audit({ user, action: 'MFA_ENROLLED', targetKind: 'user', targetId: profile.id, meta: { method } });
    }
  }

  if (!ok) {
    await recordMfaFailure(profile.id);
    await audit({ user, action: 'MFA_FAILED', targetKind: 'user', targetId: profile.id, meta: { method } });
    return { error };
  }

  await resetMfaFailures(profile.id);
  await markMfaSessionVerified(profile.id, sessionId);
  await audit({ user, action: 'MFA_VERIFIED', targetKind: 'user', targetId: profile.id, meta: { method } });
  revalidatePath('/', 'layout');
  redirect('/admin');
}
