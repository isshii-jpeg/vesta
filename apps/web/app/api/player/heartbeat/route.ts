// POST /api/player/heartbeat
// Player から定期的に呼ばれて生存報告 (将来 Realtime に置き換え可)
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { authenticatePlayer } from '@/lib/player-auth';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const player = await authenticatePlayer(request);
  if (!player) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  await prisma.player.update({
    where: { id: player.id },
    data: { lastSeenAt: new Date(), status: 'ONLINE' },
  });
  return NextResponse.json({ ok: true, serverTime: new Date().toISOString() });
}
