// 端末に配信するプレイリストの解決ロジック。
//
// api/player/config/route.ts に直書きされていたものをここに移した。理由は、
// 「端末が実際に受け取る内容」を管理画面からも同じ計算で再現できるようにするため。
// 別実装で近似すると、まさに食い違いを調べたい場面で当てにならない。
//
// 指紋 (fingerprint) について:
//   端末は受け取った fingerprint を heartbeat でそのまま返す。管理画面は「今この端末に
//   配信されるはずの fingerprint」を再計算して並べる。一致しなければ、端末が古い内容を
//   握ったまま動いている。署名 URL は 1 時間で変わるので指紋には含めない。
//   また署名失敗で一時的に脱落したアイテムでも指紋が揺れないよう、指紋は「配信意図
//   のあるアイテム列」(status/campaign フィルタ後・署名前) に対して計算する。

import { prisma } from './prisma';
import { createAdminClient } from './supabase/admin';
import { isWithinSchedule, parseSchedule } from './schedule';
import { parsePlaylistSlots, currentSlot } from './playlist-slots';
import type { Ad, Campaign, MediaType, Transition } from '@prisma/client';

export const SIGNED_URL_TTL_SEC = 60 * 60; // 1h

type AdWithCampaign = Ad & { campaign: Campaign | null };

// 配信可能判定。独立広告 (campaign なし) は常時 OK。
export function isAdRunning(ad: AdWithCampaign, now: Date): boolean {
  if (!ad.campaign) return true;
  const c = ad.campaign;
  if (c.status !== 'ACTIVE') return false;
  if (now < c.startDate || now > c.endDate) return false;
  if (!isWithinSchedule(parseSchedule(c.scheduleJson), now)) return false;
  return true;
}

export type ResolvedItem = {
  adId: string;
  mediaUrl: string;
  mediaType: MediaType;
  durationSec: number;
  orderIndex: number;
  transition: Transition;
};

// 配信意図はあるのに端末へ送れなかったアイテム。黙って捨てると
// 「エディタには出るのに端末には来ない」が無言で起きるので、必ず持ち回す。
export type DroppedItem = {
  adId: string;
  adTitle: string;
  mediaPath: string;
  reason: 'sign_failed';
};

export type ResolvedPlaylist = {
  playlistId: string;
  playlistName: string;
  deviceLocal: boolean;
  // 時間帯スロットで選ばれたなら true (割当デフォルトではない)
  fromSlot: boolean;
  fingerprint: string;
  items: ResolvedItem[];
  dropped: DroppedItem[];
};

// FNV-1a 32bit。暗号用途ではなく「変わったかどうか」の判定にしか使わない。
// 端末側では再計算せずサーバの値をそのまま echo させるので、実装は1箇所で足りる。
function fnv1a(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

function fingerprintOf(
  playlistId: string,
  items: { adId: string; orderIndex: number; durationSec: number; mediaType: string; transition: string }[],
): string {
  const body = items
    .map((it) => `${it.adId}:${it.orderIndex}:${it.durationSec}:${it.mediaType}:${it.transition}`)
    .join('|');
  return `${items.length}-${fnv1a(`${playlistId}#${body}`)}`;
}

// この端末が今この瞬間に再生すべきプレイリストの ID。
// 時間帯スロットがマッチすればそれを優先、なければ割当デフォルト。
export function playlistIdForPlayer(
  player: { playlistSlotsJson: unknown; assignedPlaylistId: string | null },
  now: Date,
): { playlistId: string | null; fromSlot: boolean } {
  const slots = parsePlaylistSlots(player.playlistSlotsJson);
  const matched = currentSlot(slots, now);
  if (matched?.playlistId) return { playlistId: matched.playlistId, fromSlot: true };
  return { playlistId: player.assignedPlaylistId, fromSlot: false };
}

export async function resolvePlayerPlaylist(
  player: { playlistSlotsJson: unknown; assignedPlaylistId: string | null },
  now: Date,
): Promise<ResolvedPlaylist | null> {
  const { playlistId, fromSlot } = playlistIdForPlayer(player, now);
  if (!playlistId) return null;

  const pl = await prisma.playlist.findUnique({
    where: { id: playlistId },
    include: {
      items: {
        include: { ad: { include: { campaign: true } } },
        orderBy: { orderIndex: 'asc' },
        where: { ad: { status: { in: ['APPROVED', 'SCHEDULED', 'LIVE'] } } },
      },
    },
  });
  if (!pl) return null;

  const intended = pl.items.filter((it) => isAdRunning(it.ad, now));
  const fingerprint = fingerprintOf(
    pl.id,
    intended.map((it) => ({
      adId: it.adId,
      orderIndex: it.orderIndex,
      durationSec: it.durationOverride ?? it.ad.durationSec,
      mediaType: it.ad.mediaType,
      transition: it.transition,
    })),
  );

  // 署名は一括発行。1件ずつ createSignedUrl を呼ぶと素材数ぶん HTTP 往復が出るうえ、
  // 個別の失敗理由も拾えなかった。
  const paths = Array.from(new Set(intended.map((it) => it.ad.mediaUrl)));
  const signedByPath = new Map<string, string | null>();
  if (paths.length > 0) {
    const supabase = createAdminClient();
    const { data, error } = await supabase.storage
      .from('ads')
      .createSignedUrls(paths, SIGNED_URL_TTL_SEC);
    if (error) {
      console.error('[player-config] createSignedUrls failed', {
        playlistId: pl.id,
        pathCount: paths.length,
        error: error.message,
      });
    }
    for (const row of data ?? []) {
      signedByPath.set(row.path ?? '', row.error ? null : row.signedUrl);
    }
  }

  const items: ResolvedItem[] = [];
  const dropped: DroppedItem[] = [];
  for (const it of intended) {
    const url = signedByPath.get(it.ad.mediaUrl) ?? null;
    if (!url) {
      // ストレージに実体が無い / パス不整合。以前はここで黙って filter していたため、
      // 管理画面には出るのに端末には永久に来ない素材が観測不能だった。
      console.error('[player-config] sign failed, item dropped', {
        playlistId: pl.id,
        adId: it.adId,
        mediaPath: it.ad.mediaUrl,
      });
      dropped.push({
        adId: it.adId,
        adTitle: it.ad.title,
        mediaPath: it.ad.mediaUrl,
        reason: 'sign_failed',
      });
      continue;
    }
    items.push({
      adId: it.adId,
      mediaUrl: url,
      mediaType: it.ad.mediaType,
      durationSec: it.durationOverride ?? it.ad.durationSec,
      orderIndex: it.orderIndex,
      transition: it.transition,
    });
  }

  return {
    playlistId: pl.id,
    playlistName: pl.name,
    deviceLocal: pl.deviceLocal,
    fromSlot,
    fingerprint,
    items,
    dropped,
  };
}
