// 招待メールから初めて来たユーザーの Prisma User profile を作る。
//
// role / orgId は必ずサーバ側の Invite 行から取る。Supabase の user_metadata は
// ログイン中の本人が supabase.auth.updateUser({ data }) で自由に書き換えられるため、
// そこから role を読むと招待された広告主が自分を ADMIN にできてしまう。
import type { User as PrismaUser, UserRole } from '@prisma/client';
import { prisma } from './prisma';

// 招待で付与してよいロール。管理者系は招待経由では絶対に作らない
// (管理者は /admin/admins, /admin/team から直接 profile 付きで作成される)。
const INVITABLE_ROLES: UserRole[] = ['ADVERTISER_ADMIN', 'ADVERTISER_MEMBER'];

export async function ensureProfileFromInvite(
  id: string,
  email: string,
): Promise<PrismaUser | null> {
  const existing = await prisma.user.findUnique({ where: { id } });
  if (existing) return existing;

  const invite = await prisma.invite.findFirst({
    where: {
      email,
      acceptedAt: null,
      expiresAt: { gt: new Date() },
      role: { in: INVITABLE_ROLES },
    },
    orderBy: { createdAt: 'desc' },
  });
  if (!invite) return null;

  const profile = await prisma.user.create({
    data: { id, email, orgId: invite.orgId, role: invite.role },
  });
  await prisma.invite.updateMany({
    where: { email, acceptedAt: null },
    data: { acceptedAt: new Date() },
  });
  return profile;
}

// ?next= に外部 URL を渡されて別サイトへ飛ばされないよう、同一オリジンの相対パスだけ許す
export function safeNextPath(next: string | undefined | null, fallback: string): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) {
    return fallback;
  }
  return next;
}
