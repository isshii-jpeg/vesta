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
import { signMediaUrl } from '@/lib/media-storage';
import { authenticatePlayer } from '@/lib/player-auth';
import { markSeen } from '@/lib/player-uptime';
import {
  resolvePlayerPlaylist,
  isAdRunning,
  parsePlayerCaps,
  PLAYER_CAPS_HEADER,
  SIGNED_URL_TTL_SEC,
} from '@/lib/player-config';
import { parseWbgtConfig, applyFacilityWbgtRules } from '@/lib/wbgt';
import { isChainRestricted } from '@/lib/facility-restriction';
import { activeEmergencyFor } from '@/lib/admin-ops/emergency-core';
import { parseDisplayConfig } from '@/lib/display';
import { resolveWbgt } from '@/lib/wbgt-resolve';
import { getTokyoWbgtSource } from '@/lib/wbgt-source';
import type { PlayerConfig } from '@matchup/shared-types';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const player = await authenticatePlayer(request);
  if (!player) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  // 状態は lib/player-status.ts の deriveStatus が lastSeenAt から計算するので、
  // ここでは lastSeenAt のみ更新 (status 列は使わない)
  // (オフラインからの復帰ならその区間を稼働履歴に残す: lib/player-uptime.ts)
  await markSeen(player);

  const now = new Date();
  const sign = (path: string): Promise<string | null> => signMediaUrl(path, SIGNED_URL_TTL_SEC);

  // ── PLAYLIST モード ──
  // 解決は lib/player-config.ts に集約 (管理画面が同じ計算を再現できるようにするため)
  // 端末が申告した対応機能 (長尺動画の区間再生・ストリーミング)。旧端末は申告しない。
  const caps = parsePlayerCaps(request.headers.get(PLAYER_CAPS_HEADER));
  const resolved = await resolvePlayerPlaylist(player, now, { caps });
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
  // どの取得元 (環境省 / 東京暑さマップ) を見るか・観測点指定か都道府県最大値かは
  // lib/wbgt-resolve.ts に集約してある。
  let wbgtOut: PlayerConfig['wbgt'] = null;
  const wbgtRaw = parseWbgtConfig(player.wbgtConfigJson);
  // 制限モードの施設は、位置・大きさ・表示条件を決まりの値にそろえる
  const wbgtCfg = (await isChainRestricted(player.createdById)) ? applyFacilityWbgtRules(wbgtRaw) : wbgtRaw;
  if (wbgtCfg.enabled && wbgtCfg.prefecture) {
    const resolvedWbgt = await resolveWbgt(wbgtCfg, await getTokyoWbgtSource(), now);
    if (resolvedWbgt) {
      wbgtOut = {
        prefecture: wbgtCfg.prefecture,
        spotName: resolvedWbgt.spotName ?? undefined,
        source: resolvedWbgt.source,
        creditText: resolvedWbgt.creditText,
        wbgtC: resolvedWbgt.wbgtC,
        level: resolvedWbgt.level,
        levelLabel: resolvedWbgt.levelLabel,
        measuredAt: resolvedWbgt.measuredAt.toISOString(),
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

  // ── 画面の形 ──
  // 未設定の端末には送らない (端末は従来どおり画面いっぱいに出し、回転も現地のボタンのまま)
  const display = parseDisplayConfig(player.displayJson);
  const displayOut: PlayerConfig['display'] = display.configured
    ? {
        aspect: display.aspect,
        rotation: display.rotation,
        rotateBy: display.rotateBy,
        background: display.background,
      }
    : null;

  // ── 緊急のお知らせ ──
  const emergency = await activeEmergencyFor(player.id, now);

  const response: PlayerConfig = {
    playerId: player.id,
    mode: player.mode,
    playlist: playlistOut,
    ruleset: rulesetOut,
    wbgt: wbgtOut,
    display: displayOut,
    emergency: emergency
      ? { id: emergency.id, message: emergency.message, endsAt: emergency.endsAt.toISOString() }
      : null,
  };

  return NextResponse.json(response, {
    headers: { 'Cache-Control': 'no-store' },
  });
}
