// POST /api/player/logs
//
// Player 端末から再生ログをバッチで受信。APIキーで認証 → 自 player のログか検証 →
// 有効な Ad ID の entry のみ writeMany。広告主ダッシュボードの集計ソース。
//
// 契約は @vesta/shared-types の PlayLogBatch に準拠。
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { authenticatePlayer } from '@/lib/player-auth';
import { PlayLogBatchSchema } from '@vesta/shared-types';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const player = await authenticatePlayer(request);
  if (!player) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const raw = await request.json().catch(() => null);
  const parsed = PlayLogBatchSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'invalid_batch', issues: parsed.error.flatten() },
      { status: 400 },
    );
  }

  // API キーで認証された player と batch 内の player が一致すること
  if (parsed.data.playerId !== player.id) {
    return NextResponse.json({ error: 'player_mismatch' }, { status: 403 });
  }

  const { entries } = parsed.data;
  if (entries.length === 0) {
    return NextResponse.json({ accepted: 0 });
  }

  // 存在する Ad のみ受理 (削除された広告のログは捨てる)
  const adIds = [...new Set(entries.map((e) => e.adId))];
  const ads = await prisma.ad.findMany({
    where: { id: { in: adIds } },
    select: { id: true, orgId: true },
  });
  const validAd = new Map(ads.map((a) => [a.id, a.orgId]));
  const valid = entries.filter((e) => validAd.has(e.adId));

  // campaignId は将来のキャンペーン紐付け用。今は null で保存
  await prisma.playLog.createMany({
    data: valid.map((e) => ({
      playerId: player.id,
      adId: e.adId,
      campaignId: null,
      playedAt: new Date(e.playedAt),
      durationSec: e.durationSec,
      completed: e.completed,
      impressionId: e.impressionId,
    })),
  });

  await prisma.player.update({
    where: { id: player.id },
    data: { lastSeenAt: new Date(), status: 'ONLINE' },
  });

  return NextResponse.json({ accepted: valid.length, skipped: entries.length - valid.length });
}
