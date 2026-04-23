// GET /api/player/config
//
// Player 起動時/再接続時に呼ぶ。APIキーで認証 → 自分の mode と割当 (playlist or ruleset)
// と素材の signed URL を返す。signed URL は1時間有効。
//
// レスポンス形式は @vesta/shared-types の PlayerConfig に準拠。
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { createAdminClient } from '@/lib/supabase/admin';
import { authenticatePlayer } from '@/lib/player-auth';
import type { PlayerConfig } from '@vesta/shared-types';

const SIGNED_URL_TTL_SEC = 60 * 60; // 1h

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const player = await authenticatePlayer(request);
  if (!player) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  // last_seen_at を更新 (heartbeat 兼用)
  await prisma.player.update({
    where: { id: player.id },
    data: { lastSeenAt: new Date(), status: 'ONLINE' },
  });

  const supabase = createAdminClient();
  const sign = async (path: string): Promise<string | null> => {
    const { data, error } = await supabase.storage
      .from('ads')
      .createSignedUrl(path, SIGNED_URL_TTL_SEC);
    return error ? null : data.signedUrl;
  };

  // ── PLAYLIST モード ──
  let playlistOut: PlayerConfig['playlist'] = null;
  if (player.assignedPlaylistId) {
    const pl = await prisma.playlist.findUnique({
      where: { id: player.assignedPlaylistId },
      include: {
        items: {
          include: { ad: true },
          orderBy: { orderIndex: 'asc' },
          // APPROVED でない広告は配信しない (差戻し済を再生しないため)
          where: { ad: { status: { in: ['APPROVED', 'SCHEDULED', 'LIVE'] } } },
        },
      },
    });
    if (pl) {
      const items = await Promise.all(
        pl.items.map(async (it) => {
          const url = await sign(it.ad.mediaUrl);
          return url
            ? {
                adId: it.ad.id,
                mediaUrl: url,
                durationSec: it.durationOverride ?? it.ad.durationSec,
                orderIndex: it.orderIndex,
              }
            : null;
        }),
      );
      playlistOut = {
        id: pl.id,
        items: items.filter((i): i is NonNullable<typeof i> => i !== null),
      };
    }
  }

  // ── DYNAMIC モード ──
  let rulesetOut: PlayerConfig['ruleset'] = null;
  if (player.assignedRulesetId) {
    const rs = await prisma.ruleset.findUnique({
      where: { id: player.assignedRulesetId },
      include: {
        rulesetAds: {
          include: { ad: true },
          orderBy: { priority: 'desc' },
          where: { ad: { status: { in: ['APPROVED', 'SCHEDULED', 'LIVE'] } } },
        },
      },
    });
    if (rs) {
      const ads = await Promise.all(
        rs.rulesetAds.map(async (ra) => {
          const url = await sign(ra.ad.mediaUrl);
          return url
            ? {
                adId: ra.ad.id,
                mediaUrl: url,
                durationSec: ra.ad.durationSec,
                targetingRules: ra.ad.targetingRulesJson as Record<string, unknown>,
                priority: ra.priority,
              }
            : null;
        }),
      );
      rulesetOut = {
        id: rs.id,
        dsl: rs.dslJson as Record<string, unknown>,
        ads: ads.filter((a): a is NonNullable<typeof a> => a !== null),
      };
    }
  }

  const response: PlayerConfig = {
    playerId: player.id,
    mode: player.mode,
    playlist: playlistOut,
    ruleset: rulesetOut,
  };

  return NextResponse.json(response, {
    headers: { 'Cache-Control': 'no-store' },
  });
}
