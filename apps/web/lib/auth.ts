// 認証ヘルパ
//
// Supabase セッション → Prisma User profile の解決を一元化する。
// Server Component / Server Action / Route Handler から呼ぶ。
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { createClient } from './supabase/server';
import { prisma } from './prisma';
import type { User as PrismaUser, UserRole } from '@prisma/client';

export type AuthedUser = {
  id: string;
  email: string;
  role: UserRole;
  orgId: string;
  orgName: string;
};

// 同一リクエスト内で複数回呼ばれても1度しか取得しないようキャッシュ
export const getCurrentUser = cache(async (): Promise<AuthedUser | null> => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.email) return null;

  const profile = await prisma.user.findUnique({
    where: { id: user.id },
    include: { org: true },
  });
  if (!profile) return null;

  return {
    id: profile.id,
    email: profile.email,
    role: profile.role,
    orgId: profile.orgId,
    orgName: profile.org.name,
  };
});

export async function requireUser(): Promise<AuthedUser> {
  const user = await getCurrentUser();
  if (!user) redirect('/login');
  return user;
}

// グローバル / ローカル いずれかの管理者を許可する。通常の管理画面ページで使う。
// 一覧クエリには adminScopeWhere() を組み合わせてフィルタする。
export async function requireAdmin(): Promise<AuthedUser> {
  const user = await requireUser();
  if (user.role !== 'ADMIN' && user.role !== 'LOCAL_ADMIN') redirect('/advertiser');
  return user;
}

// グローバル管理者 (ADMIN) のみを許可する。LOCAL_ADMIN は拒否してダッシュボードに戻す。
// 管理者管理 / システム設定 / 全データに触れる操作で使う。
export async function requireGlobalAdmin(): Promise<AuthedUser> {
  const user = await requireUser();
  if (user.role !== 'ADMIN') redirect('/admin');
  return user;
}

export function isLocalAdmin(user: AuthedUser): boolean {
  return user.role === 'LOCAL_ADMIN';
}

// Prisma の where に差し込むスコープ条件。
// グローバル管理者: 全件 (空オブジェクト)
// ローカル管理者: createdById = self.id でフィルタ
export function adminScopeWhere(
  user: AuthedUser,
): { createdById: string } | Record<string, never> {
  return isLocalAdmin(user) ? { createdById: user.id } : {};
}

export async function requireAdvertiser(): Promise<AuthedUser> {
  const user = await requireUser();
  if (user.role === 'ADMIN' || user.role === 'LOCAL_ADMIN') redirect('/admin');
  return user;
}
