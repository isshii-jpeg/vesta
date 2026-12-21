'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { prisma } from '@/lib/prisma';
import { homePathFor } from '@/lib/auth';
import { LOGIN_ID_PATTERN, storeLoginEmail } from '@/lib/store-login';
import { clearMfaSession, isMfaRequired, sessionIdFromAccessToken } from '@/lib/mfa';

// メールアドレス、または店舗管理者のログインID (「@」を含まない場合) を受け付ける。
// ログインID は合成メール (lib/store-login.ts) に変換して Supabase に渡す。
const LoginSchema = z.object({
  email: z.string().min(1),
  password: z.string().min(1),
});

export async function login(formData: FormData) {
  const parsed = LoginSchema.safeParse({
    email: formData.get('email'),
    password: formData.get('password'),
  });
  if (!parsed.success) {
    return { error: 'ID / メールアドレスまたはパスワードの形式が正しくありません' };
  }

  const identifier = parsed.data.email.trim();
  let email: string;
  if (identifier.includes('@')) {
    const asEmail = z.string().email().safeParse(identifier);
    if (!asEmail.success) {
      return { error: 'ID / メールアドレスまたはパスワードの形式が正しくありません' };
    }
    email = asEmail.data;
  } else {
    const asId = identifier.toLowerCase();
    if (!LOGIN_ID_PATTERN.test(asId)) {
      return { error: 'ID / メールアドレスまたはパスワードの形式が正しくありません' };
    }
    email = storeLoginEmail(asId);
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password: parsed.data.password,
  });
  if (error || !data.user) {
    return { error: 'ID / メールアドレスまたはパスワードが間違っています' };
  }

  const profile = await prisma.user.findUnique({ where: { id: data.user.id } });
  if (!profile) {
    await supabase.auth.signOut();
    return { error: 'プロファイルが見つかりません。管理者に連絡してください。' };
  }

  revalidatePath('/', 'layout');
  // グローバル管理者はパスワードだけでは入れない。2段階認証 (/auth/mfa) を挟む
  if (isMfaRequired(profile.role)) redirect('/auth/mfa');
  redirect(homePathFor(profile.role));
}

export async function logout() {
  const supabase = await createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const sessionId = session ? sessionIdFromAccessToken(session.access_token) : null;
  if (sessionId) await clearMfaSession(sessionId);
  await supabase.auth.signOut();
  revalidatePath('/', 'layout');
  redirect('/login');
}
