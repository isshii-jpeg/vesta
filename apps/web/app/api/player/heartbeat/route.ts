// POST /api/player/heartbeat
// Player から定期的に呼ばれて生存報告 + 現在の再生状態を更新。
// body は任意: { currentAdId?, lastError? } を受け取って Player レコードを更新する。
// レスポンスに sleep フラグを含めることで、営業時間外は端末側で黒画面オーバーレイを出す。
// (将来 Realtime に置き換える時もここを source of truth に)
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { authenticatePlayer } from '@/lib/player-auth';
import { parseSchedule, isWithinSchedule } from '@/lib/schedule';

export const dynamic = 'force-dynamic';

const BodySchema = z
  .object({
    currentAdId: z.string().nullable().optional(),
    lastError: z.string().max(500).nullable().optional(),
    // 端末が実際に握っている配信内容の自己申告。古いクライアントは送ってこないので
    // 全て optional。未送信のフィールドは既存値を触らない。
    clientPlaylistId: z.string().max(200).nullable().optional(),
    clientFingerprint: z.string().max(100).nullable().optional(),
    clientItemCount: z.number().int().nonnegative().max(10000).nullable().optional(),
    clientConfigOkAt: z.string().datetime().nullable().optional(),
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
    clientPlaylistId?: string | null;
    clientFingerprint?: string | null;
    clientItemCount?: number | null;
    clientConfigOkAt?: Date | null;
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
  if (body.clientPlaylistId !== undefined) data.clientPlaylistId = body.clientPlaylistId;
  if (body.clientFingerprint !== undefined) data.clientFingerprint = body.clientFingerprint;
  if (body.clientItemCount !== undefined) data.clientItemCount = body.clientItemCount;
  if (body.clientConfigOkAt !== undefined) {
    data.clientConfigOkAt = body.clientConfigOkAt ? new Date(body.clientConfigOkAt) : null;
  }

  await prisma.player.update({
    where: { id: player.id },
    data,
  });

  // 営業時間スケジュール判定 (空 schedule = 常時稼働 = sleep=false)
  const schedule = parseSchedule(player.activeScheduleJson);
  const awake = isWithinSchedule(schedule);

  // PENDING のコマンドを ACKED に遷移させて Player に渡す。
  // 同じ heartbeat 内でアトミックに行うため updateMany → findMany の順。
  // 15 分以上 PENDING のままだった古いコマンドは EXPIRED 扱いで配信しない。
  const now = new Date();
  const cutoff = new Date(now.getTime() - 15 * 60 * 1000);
  await prisma.playerCommand.updateMany({
    where: { playerId: player.id, status: 'PENDING', issuedAt: { lt: cutoff } },
    data: { status: 'EXPIRED' },
  });
  await prisma.playerCommand.updateMany({
    where: { playerId: player.id, status: 'PENDING' },
    data: { status: 'ACKED', ackedAt: now },
  });
  const commands = await prisma.playerCommand.findMany({
    where: { playerId: player.id, status: 'ACKED', completedAt: null },
    orderBy: { issuedAt: 'asc' },
    select: { id: true, type: true, payloadJson: true },
  });

  return NextResponse.json({
    ok: true,
    serverTime: new Date().toISOString(),
    sleep: !awake,
    schedule,
    commands,
  });
}
