// POST /api/player/audience
//
// Player 端末 (またはサイドカー) から匿名視聴イベントをバッチ受信。
// AudienceEvent (年齢層 / 性別 / 人数 / 注視秒数 / impressionId) のみ保存。
//
// プライバシー設計:
//   - 顔画像 / 特徴量ベクトル / 個人特定情報は決して受け取らない (Schema 上もカラム無し)
//   - 端末側で集計済みの統計値のみ受理
//   - APIキー認証 + 自分の player のものだけ受理
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { authenticatePlayer } from '@/lib/player-auth';
import { AudienceEventBatchSchema } from '@matchup/shared-types';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const player = await authenticatePlayer(request);
  if (!player) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const raw = await request.json().catch(() => null);
  const parsed = AudienceEventBatchSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'invalid_batch', issues: parsed.error.flatten() },
      { status: 400 },
    );
  }
  if (parsed.data.playerId !== player.id) {
    return NextResponse.json({ error: 'player_mismatch' }, { status: 403 });
  }

  const { entries } = parsed.data;
  if (entries.length === 0) return NextResponse.json({ accepted: 0 });

  await prisma.audienceEvent.createMany({
    data: entries.map((e) => ({
      playerId: player.id,
      observedAt: new Date(e.observedAt),
      estimatedAgeBucket: e.estimatedAgeBucket ?? null,
      estimatedGender: e.estimatedGender ?? null,
      estimatedCount: e.estimatedCount,
      attentionSeconds: Math.round(e.attentionSeconds),
      impressionId: e.impressionId ?? null,
    })),
  });

  await prisma.player.update({
    where: { id: player.id },
    data: { lastSeenAt: new Date(), status: 'ONLINE' },
  });

  return NextResponse.json({ accepted: entries.length });
}
