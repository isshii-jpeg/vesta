// GET /api/admin/player-screenshot-meta?playerId=...
// 管理画面のスクリーン Viewer が polling して、最新キャプチャ時刻を取得する。
// 認証: 管理者セッション。
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireAdmin } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  await requireAdmin();
  const { searchParams } = new URL(request.url);
  const playerId = searchParams.get('playerId');
  if (!playerId) return NextResponse.json({ error: 'playerId required' }, { status: 400 });
  const p = await prisma.player.findUnique({
    where: { id: playerId },
    select: { lastScreenshotAt: true },
  });
  if (!p) return NextResponse.json({ error: 'not found' }, { status: 404 });
  return NextResponse.json({ lastScreenshotAt: p.lastScreenshotAt?.toISOString() ?? null });
}
