// Supabase invite/email link のコールバック
// code を session に交換 → User profile が無ければ作成 → next にリダイレクト
import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { prisma } from '@/lib/prisma';
import type { UserRole } from '@prisma/client';

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const next = url.searchParams.get('next') ?? '/advertiser';

  if (!code) {
    return NextResponse.redirect(new URL('/login?error=no_code', url.origin));
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);
  if (error || !data.user?.email) {
    return NextResponse.redirect(new URL('/login?error=exchange_failed', url.origin));
  }

  // 招待時に metadata に詰めた orgId / role を取り出す
  const metadata = data.user.user_metadata as { orgId?: string; role?: UserRole };
  const existing = await prisma.user.findUnique({ where: { id: data.user.id } });

  if (!existing) {
    if (!metadata.orgId || !metadata.role) {
      // 想定外: 招待 metadata が無い → ログアウトさせる
      await supabase.auth.signOut();
      return NextResponse.redirect(new URL('/login?error=missing_metadata', url.origin));
    }
    await prisma.user.create({
      data: {
        id: data.user.id,
        email: data.user.email,
        orgId: metadata.orgId,
        role: metadata.role,
      },
    });
    // Invite 受諾済みマーク
    await prisma.invite.updateMany({
      where: { email: data.user.email, acceptedAt: null },
      data: { acceptedAt: new Date() },
    });
  }

  return NextResponse.redirect(new URL(next, url.origin));
}
