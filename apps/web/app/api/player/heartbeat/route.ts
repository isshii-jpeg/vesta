// POST /api/player/heartbeat
// Player から定期的に呼ばれて生存報告 + 現在の再生状態を更新。
// body は任意: { currentAdId?, lastError? } を受け取って Player レコードを更新する。
// (将来 Realtime に置き換える時もここを source of truth に)
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { authenticatePlayer } from '@/lib/player-auth';

export const dynamic = 'force-dynamic';

const BodySchema = z
  .object({
    currentAdId: z.string().nullable().optional(),
    lastError: z.string().max(500).nullable().optional(),
  })
  .partial();

export async function POST(request: Request) {
  const player = await authenticatePlayer(request);
  if (!player) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  let body: z.infer<typeof BodySchema> = {};
  try {
    const raw = await request.json();
    const parsed = BodySchema.safeParse(raw);
    if (parsed.success) body = parsed.data;
  } catch {
    // body 無しの heartbeat (旧形式) も許容
  }

  const data: {
    lastSeenAt: Date;
    currentAdId?: string | null;
    currentAdStartedAt?: Date | null;
    lastError?: string | null;
  } = { lastSeenAt: new Date() };

  if (body.currentAdId !== undefined) {
    data.currentAdId = body.currentAdId;
    // 再生中の Ad が変わった場合のみ startedAt を更新
    if (body.currentAdId !== player.currentAdId) {
      data.currentAdStartedAt = body.currentAdId ? new Date() : null;
    }
  }
  if (body.lastError !== undefined) {
    data.lastError = body.lastError;
  }

  await prisma.player.update({
    where: { id: player.id },
    data,
  });
  return NextResponse.json({ ok: true, serverTime: new Date().toISOString() });
}
