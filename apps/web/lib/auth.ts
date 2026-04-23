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

export async function requireAdmin(): Promise<AuthedUser> {
  const user = await requireUser();
  if (user.role !== 'ADMIN') redirect('/advertiser');
  return user;
}

export async function requireAdvertiser(): Promise<AuthedUser> {
  const user = await requireUser();
  if (user.role === 'ADMIN') redirect('/admin');
  return user;
}
