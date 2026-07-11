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
  // EDITOR の場合のみ親 LOCAL_ADMIN の id。他ロールでは null。
  parentAdminId: string | null;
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
    parentAdminId: profile.parentAdminId,
  };
});

export async function requireUser(): Promise<AuthedUser> {
  const user = await getCurrentUser();
  if (!user) redirect('/login');
  return user;
}

// ADMIN / LOCAL_ADMIN / EDITOR のいずれかを許可する。
// /admin/* 全般のエントリ。各ページでは adminScopeWhere() と組み合わせて絞り込む。
export async function requireAdmin(): Promise<AuthedUser> {
  const user = await requireUser();
  if (user.role !== 'ADMIN' && user.role !== 'LOCAL_ADMIN' && user.role !== 'EDITOR') {
    redirect('/advertiser');
  }
  return user;
}

// ADMIN / LOCAL_ADMIN のみ。EDITOR は拒否してダッシュボードに戻す。
// チーム管理 (店舗管理者招待) / 端末作成 等で使う。
export async function requireLocalAdminOrAbove(): Promise<AuthedUser> {
  const user = await requireUser();
  if (user.role !== 'ADMIN' && user.role !== 'LOCAL_ADMIN') redirect('/admin');
  return user;
}

// グローバル管理者 (ADMIN) のみを許可する。
// 他管理者の管理 / システム設定 / 全データに触れる操作で使う。
export async function requireGlobalAdmin(): Promise<AuthedUser> {
  const user = await requireUser();
  if (user.role !== 'ADMIN') redirect('/admin');
  return user;
}

export function isLocalAdmin(user: AuthedUser): boolean {
  return user.role === 'LOCAL_ADMIN';
}
export function isEditor(user: AuthedUser): boolean {
  return user.role === 'EDITOR';
}

// Player / Playlist / Ad に共通的に乗せられるスコープ条件。
// - ADMIN: 全件
// - LOCAL_ADMIN: createdById = self.id
// - EDITOR: createdById = self.id (Playlist/Ad で使うとき。自分が作った素材だけ見える)
//   EDITOR の Player スコープは createdById では引けないので editorPlayerScope() を併用する。
export function adminScopeWhere(
  user: AuthedUser,
): { createdById: string } | Record<string, never> {
  if (user.role === 'ADMIN') return {};
  return { createdById: user.id };
}

// EDITOR が見える Player の where 句。EDITOR 以外は使わない (ADMIN/LOCAL_ADMIN は
// 既存 adminScopeWhere で済む)。
export function editorPlayerScope(user: AuthedUser): {
  editorAssignments: { some: { editorUserId: string } };
} {
  return { editorAssignments: { some: { editorUserId: user.id } } };
}

export async function requireAdvertiser(): Promise<AuthedUser> {
  const user = await requireUser();
  if (user.role === 'ADMIN' || user.role === 'LOCAL_ADMIN' || user.role === 'EDITOR') {
    redirect('/admin');
  }
  return user;
}
