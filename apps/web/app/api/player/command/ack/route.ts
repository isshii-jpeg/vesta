// POST /api/player/command/ack
// Player がコマンド実行結果をサーバに返すエンドポイント。
// body: { commandId: string, ok: boolean, result?: string, error?: string }
//
// 認証は通常の Player API key (Bearer) と同じ。
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { authenticatePlayer } from '@/lib/player-auth';

export const dynamic = 'force-dynamic';

const BodySchema = z.object({
  commandId: z.string().min(1),
  ok: z.boolean(),
  result: z.string().max(8 * 1024).nullable().optional(),
  error: z.string().max(2000).nullable().optional(),
});

export async function POST(request: Request) {
  const player = await authenticatePlayer(request);
  if (!player) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  let body: z.infer<typeof BodySchema>;
  try {
    body = BodySchema.parse(await request.json());
  } catch {
    return NextResponse.json({ error: 'bad body' }, { status: 400 });
  }

  // この command が確かに当該 Player 宛てであることを確認 (他端末のコマンドを潰せないように)
  const cmd = await prisma.playerCommand.findUnique({ where: { id: body.commandId } });
  if (!cmd || cmd.playerId !== player.id) {
    return NextResponse.json({ error: 'not found' }, { status: 404 });
  }
  if (cmd.completedAt) {
    // 既に処理済み (同一 ack の二重投稿) は冪等に OK 返す
    return NextResponse.json({ ok: true, alreadyDone: true });
  }

  await prisma.playerCommand.update({
    where: { id: body.commandId },
    data: {
      status: body.ok ? 'DONE' : 'FAILED',
      completedAt: new Date(),
      resultJson: {
        ok: body.ok,
        result: body.result ?? null,
        error: body.error ?? null,
      },
    },
  });
  return NextResponse.json({ ok: true });
}
