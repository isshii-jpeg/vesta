// GET /api/admin/screenshot/[playerId]
// 管理画面が <img src> で参照する。Supabase 署名URL を直接埋めると有効期限切れ
// 管理が面倒なので、毎回このルートが裏で署名 URL を発行 → リダイレクトする方式。
// 認証は管理者セッションを確認。
import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { signLatestScreenshot } from '@/lib/screenshot-storage';

export const dynamic = 'force-dynamic';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ playerId: string }> },
) {
  await requireAdmin();
  const { playerId } = await params;
  const url = await signLatestScreenshot(playerId, 120);
  if (!url) {
    return NextResponse.json({ error: 'no screenshot' }, { status: 404 });
  }
  return NextResponse.redirect(url, 302);
}
