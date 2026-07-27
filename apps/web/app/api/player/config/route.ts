// GET /api/player/config
//
// Player 起動時/再接続時に呼ぶ。APIキーで認証 → 自分の mode と割当 (playlist or ruleset)
// と素材の signed URL を返す。signed URL は1時間有効。
//
// 配信フィルタ:
//   - Ad.status が APPROVED / SCHEDULED / LIVE のいずれか
//   - Ad.campaign が null か、または Campaign.status === ACTIVE かつ
//     Campaign の startDate <= now <= endDate かつ schedule が現在時刻にマッチ
//
// レスポンス形式は @matchup/shared-types の PlayerConfig に準拠。
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { createAdminClient } from '@/lib/supabase/admin';
import { authenticatePlayer } from '@/lib/player-auth';
import {
  resolvePlayerPlaylist,
  isAdRunning,
  SIGNED_URL_TTL_SEC,
} from '@/lib/player-config';
import {
  PREFECTURE_TO_PREF_CDS,
  parseWbgtConfig,
  levelFromC,
  LEVEL_LABEL,
} from '@/lib/wbgt';
import type { PlayerConfig } from '@matchup/shared-types';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const player = await authenticatePlayer(request);
  if (!player) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  // 状態は lib/player-status.ts の deriveStatus が lastSeenAt から計算するので、
  // ここでは lastSeenAt のみ更新 (status 列は使わない)
  await prisma.player.update({
    where: { id: player.id },
    data: { lastSeenAt: new Date() },
  });

  const now = new Date();
  const supabase = createAdminClient();
  const sign = async (path: string): Promise<string | null> => {
    const { data, error } = await supabase.storage
      .from('ads')
      .createSignedUrl(path, SIGNED_URL_TTL_SEC);
    return error ? null : data.signedUrl;
  };

  // ── PLAYLIST モード ──
  // 解決は lib/player-config.ts に集約 (管理画面が同じ計算を再現できるようにするため)
  const resolved = await resolvePlayerPlaylist(player, now);
  const playlistOut: PlayerConfig['playlist'] = resolved
    ? {
        id: resolved.playlistId,
        fingerprint: resolved.fingerprint,
        items: resolved.items,
        droppedItems: resolved.dropped.map((d) => ({
          adId: d.adId,
          adTitle: d.adTitle,
          reason: d.reason,
        })),
      }
    : null;

  // ── DYNAMIC モード ──
  let rulesetOut: PlayerConfig['ruleset'] = null;
  if (player.assignedRulesetId) {
    const rs = await prisma.ruleset.findUnique({
      where: { id: player.assignedRulesetId },
      include: {
        rulesetAds: {
          include: { ad: { include: { campaign: true } } },
          orderBy: { priority: 'desc' },
          where: { ad: { status: { in: ['APPROVED', 'SCHEDULED', 'LIVE'] } } },
        },
      },
    });
    if (rs) {
      const ads = await Promise.all(
        rs.rulesetAds
          .filter((ra) => isAdRunning(ra.ad, now))
          .map(async (ra) => {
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

  // ── WBGT オーバーレイ ──
  // 端末設定で enabled かつ prefecture 指定があれば最新値を返す。
  // spotCode が指定されていればその観測点の値を、無ければ都道府県内最大値 (安全側) を使う。
  let wbgtOut: PlayerConfig['wbgt'] = null;
  const wbgtCfg = parseWbgtConfig(player.wbgtConfigJson);
  if (wbgtCfg.enabled && wbgtCfg.prefecture) {
    const cutoff = new Date(now.getTime() - 3 * 60 * 60 * 1000);
    let resolved: { wbgtC: number; measuredAt: Date; spotName?: string } | null = null;

    if (wbgtCfg.spotCode) {
      // 観測点指定モード
      const sample = await prisma.wbgtSample.findFirst({
        where: { wbgtNo: wbgtCfg.spotCode, measuredAt: { gte: cutoff } },
        orderBy: { measuredAt: 'desc' },
      });
      if (sample) {
        const spot = await prisma.wbgtSpot.findUnique({ where: { wbgtNo: wbgtCfg.spotCode } });
        resolved = {
          wbgtC: sample.wbgtC,
          measuredAt: sample.measuredAt,
          spotName: spot?.spotName,
        };
      }
    } else {
      // 都道府県最大値モード
      const prefCds = PREFECTURE_TO_PREF_CDS[wbgtCfg.prefecture];
      const samples = await prisma.wbgtSample.findMany({
        where: { prefCd: { in: prefCds }, measuredAt: { gte: cutoff } },
        orderBy: { measuredAt: 'desc' },
        take: 200,
      });
      if (samples.length > 0) {
        const latestAt = samples[0]!.measuredAt;
        const latestBatch = samples.filter(
          (s) => s.measuredAt.getTime() === latestAt.getTime(),
        );
        const maxC = Math.max(...latestBatch.map((s) => s.wbgtC));
        resolved = { wbgtC: maxC, measuredAt: latestAt };
      }
    }

    if (resolved) {
      const level = levelFromC(resolved.wbgtC);
      wbgtOut = {
        prefecture: wbgtCfg.prefecture,
        spotName: resolved.spotName,
        wbgtC: Math.round(resolved.wbgtC * 10) / 10,
        level,
        levelLabel: LEVEL_LABEL[level],
        measuredAt: resolved.measuredAt.toISOString(),
        position: wbgtCfg.position,
        size: wbgtCfg.size,
        sizeScale: wbgtCfg.sizeScale,
        showSpotName: wbgtCfg.showSpotName,
        showLevelLabel: wbgtCfg.showLevelLabel,
        showCredit: wbgtCfg.showCredit,
        mode: wbgtCfg.mode,
        betweenAdsSec: wbgtCfg.betweenAdsSec,
        intervalMinutes: wbgtCfg.intervalMinutes,
        intervalShowSec: wbgtCfg.intervalShowSec,
        alertThreshold: wbgtCfg.alertThreshold,
      };
    }
  }

  const response: PlayerConfig = {
    playerId: player.id,
    mode: player.mode,
    playlist: playlistOut,
    ruleset: rulesetOut,
    wbgt: wbgtOut,
  };

  return NextResponse.json(response, {
    headers: { 'Cache-Control': 'no-store' },
  });
}
