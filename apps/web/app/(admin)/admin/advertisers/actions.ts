'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth';
import {
  AdminFlowError,
  cancelInviteCore,
  createAdvertiserDirectCore,
  inviteAdvertiserCore,
  resendInviteCore,
} from '@/lib/admin-ops/ads-core';

const PAGE = '/admin/advertisers';

function redirectWith(error?: string, success?: string): never {
  const params = new URLSearchParams();
  if (error) params.set('error', error);
  if (success) params.set('ok', success);
  const qs = params.toString();
  redirect(`${PAGE}${qs ? `?${qs}` : ''}`);
}

// core を呼び、AdminFlowError (画面では ?error= で戻していた失敗) をリダイレクトに変換する。
// それ以外の Error はそのまま投げる (画面側でも throw していたもの)。
async function runFlow<T extends { message: string }>(fn: () => Promise<T>): Promise<never> {
  let result: T;
  try {
    result = await fn();
  } catch (e) {
    if (e instanceof AdminFlowError) {
      if (e.revalidate) revalidatePath(PAGE);
      redirectWith(e.message);
    }
    throw e;
  }
  revalidatePath(PAGE);
  redirectWith(undefined, result.message);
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
  await runFlow(() => inviteAdvertiserCore(admin, parsed.data));
}

// 直接作成 (メール招待なし)。管理者が初期パスワードを広告主に口頭/Slack/別メールなどで伝える前提。
const DirectSchema = z.object({
  email: z.string().email(),
  orgName: z.string().min(1).max(200),
  password: z.string().min(8).max(100),
});

export async function createAdvertiserDirect(formData: FormData) {
  const admin = await requireAdmin();
  const parsed = DirectSchema.safeParse({
    email: formData.get('email'),
    orgName: formData.get('orgName'),
    password: formData.get('password'),
  });
  if (!parsed.success) {
    redirectWith('メールアドレス / 組織名 / パスワード (8文字以上) を確認してください');
  }
  await runFlow(() => createAdvertiserDirectCore(admin, parsed.data));
}

export async function resendInvite(inviteId: string) {
  const admin = await requireAdmin();
  await runFlow(() => resendInviteCore(admin, inviteId));
}

export async function cancelInvite(inviteId: string) {
  const admin = await requireAdmin();
  await runFlow(() => cancelInviteCore(admin, inviteId));
}
