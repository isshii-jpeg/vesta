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
//
// 運営広告の挿入について:
//   プレイリスト本体 (ローカル管理者のコンテンツ) の合間に、InsertionAd プールの広告を
//   ここで差し込んでから配る。頻度と除外の判定は lib/ad-insertion.ts。指紋は挿入後の
//   列に対して計算するので、挿入設定を変えれば指紋も変わり、同期状態の突き合わせに乗る。

import { prisma } from './prisma';
import { createAdminClient } from './supabase/admin';
import { isWithinSchedule, parseSchedule } from './schedule';
import { parsePlaylistSlots, currentSlot } from './playlist-slots';
import { getSetting } from './app-settings';
import {
  composeWithInsertions,
  decideInsertion,
  insertionPeriodState,
  matchesInsertionTarget,
  parseInsertionOverride,
  playerChainIds,
  weightedCycle,
  type InsertionDecision,
  type InsertionOffReason,
} from './ad-insertion';
import type { Ad, Campaign, MediaType, PlayerTier, Transition } from '@prisma/client';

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
  // 運営広告として挿入されたアイテム (プレイリスト本体には存在しない)
  inserted: boolean;
};

// 運営広告の挿入がこの端末にどう効いたか。管理画面の表示用。
export type InsertionSummary =
  | { active: false; reason: InsertionOffReason }
  | {
      active: true;
      source: 'OVERRIDE' | 'BAND' | 'BASE';
      everyN: number;
      adsPerBreak: number;
      // 合成後の 1 ループに含まれる本数
      localCount: number;
      insertedCount: number;
      // 今この端末に出せる広告の種類数
      poolSize: number;
    };

// resolvePlayerPlaylist が端末について知る必要のある列。
// 除外フラグを渡し忘れると契約違反の配信になるので、省略可能にはしない。
export type PlaylistTarget = {
  id: string;
  playlistSlotsJson: unknown;
  assignedPlaylistId: string | null;
  tier: PlayerTier;
  createdById: string | null;
  adInsertionExcluded: boolean;
  adInsertionOverrideJson: unknown;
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
  insertion: InsertionSummary;
};

const DELIVERABLE_STATUSES = ['APPROVED', 'SCHEDULED', 'LIVE'] as const;

// この端末への挿入可否と頻度を決める (プールの中身はまだ見ない)。
async function decideInsertionFor(
  player: PlaylistTarget,
  now: Date,
  assumeEnabled: boolean,
): Promise<InsertionDecision> {
  // 契約による除外は、担当ローカル管理者 (createdById) か、この端末を担当する
  // 店舗管理者 (EditorPlayer) の誰か 1 人でも契約フラグが立っていれば効く。
  const [rules, contracted] = await Promise.all([
    getSetting('adInsertion.rules'),
    prisma.user.count({
      where: {
        adFreeContract: true,
        OR: [
          ...(player.createdById ? [{ id: player.createdById }] : []),
          { editorAssignments: { some: { playerId: player.id } } },
        ],
      },
    }),
  ]);
  return decideInsertion(
    assumeEnabled ? { ...rules, enabled: true } : rules,
    {
      excludedPlayer: player.adInsertionExcluded,
      excludedContract: contracted > 0,
      override: parseInsertionOverride(player.adInsertionOverrideJson),
    },
    now,
  );
}

// 端末 id → その端末が属するチェーン (ローカル管理者 id) の集合。
// 挿入広告のチェーン指定 (InsertionAd.targetMode / targetAdminIds) の判定に使う。
export async function loadPlayerChainIds(playerIds: string[]): Promise<Map<string, Set<string>>> {
  if (playerIds.length === 0) return new Map();
  const rows = await prisma.player.findMany({
    where: { id: { in: playerIds } },
    select: {
      id: true,
      createdBy: { select: { id: true, role: true, parentAdminId: true } },
      editorAssignments: { select: { editor: { select: { parentAdminId: true } } } },
    },
  });
  return new Map(
    rows.map((r) => [
      r.id,
      playerChainIds({
        createdBy: r.createdBy,
        editorParentAdminIds: r.editorAssignments.map((e) => e.editor.parentAdminId),
      }),
    ]),
  );
}

// 今この端末に出せる挿入広告を、重みつきの出現順 1 周ぶんにして返す。
// ティア・掲載期間・チェーン指定・キャンペーン期間をすべて満たすものだけが入る。
async function loadInsertionCycle(
  player: Pick<PlaylistTarget, 'id' | 'tier'>,
  now: Date,
): Promise<AdWithCampaign[]> {
  const [pool, chains] = await Promise.all([
    prisma.insertionAd.findMany({
      where: { enabled: true, ad: { status: { in: [...DELIVERABLE_STATUSES] } } },
      include: { ad: { include: { campaign: true } } },
      // 並びを固定する (同じ設定なら同じ合成結果 = 同じ指紋になるように)
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }),
    loadPlayerChainIds([player.id]),
  ]);
  const myChains = chains.get(player.id) ?? new Set<string>();
  const eligible = pool.filter(
    (p) =>
      (p.tiers.length === 0 || p.tiers.includes(player.tier)) &&
      insertionPeriodState(p, now) === 'RUNNING' &&
      matchesInsertionTarget(p, myChains) &&
      isAdRunning(p.ad, now),
  );
  return weightedCycle(eligible.map((p) => ({ item: p.ad, weight: p.weight })));
}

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
  player: PlaylistTarget,
  now: Date,
  // assumeInsertionEnabled: 全体スイッチが OFF でも ON だったものとして合成する。
  // 管理画面のプレビュー専用 (端末に配る経路では絶対に指定しない)。除外判定はそのまま効く。
  opts: { assumeInsertionEnabled?: boolean } = {},
): Promise<ResolvedPlaylist | null> {
  const { playlistId, fromSlot } = playlistIdForPlayer(player, now);
  if (!playlistId) return null;

  const pl = await prisma.playlist.findUnique({
    where: { id: playlistId },
    include: {
      items: {
        include: { ad: { include: { campaign: true } } },
        orderBy: { orderIndex: 'asc' },
        where: { ad: { status: { in: [...DELIVERABLE_STATUSES] } } },
      },
    },
  });
  if (!pl) return null;

  const local = pl.items.filter((it) => isAdRunning(it.ad, now));

  // ── 運営広告の挿入 ──
  type Intended = {
    adId: string;
    ad: AdWithCampaign;
    orderIndex: number;
    durationOverride: number | null;
    transition: Transition;
    inserted: boolean;
  };
  let intended: Intended[] = local.map((it) => ({
    adId: it.adId,
    ad: it.ad,
    orderIndex: it.orderIndex,
    durationOverride: it.durationOverride,
    transition: it.transition,
    inserted: false,
  }));
  let insertion: InsertionSummary;
  const decision = await decideInsertionFor(player, now, opts.assumeInsertionEnabled === true);
  if (!decision.active) {
    insertion = decision;
  } else if (local.length === 0) {
    // ローカルコンテンツが無い端末を広告だけの画面にはしない
    insertion = { active: false, reason: 'NO_LOCAL' };
  } else {
    const cycle = await loadInsertionCycle(player, now);
    if (cycle.length === 0) {
      insertion = { active: false, reason: 'NO_ADS' };
    } else {
      const base = intended;
      // 挿入が効いているときだけ orderIndex を合成後の位置に振り直す
      // (挿入なしの端末は従来どおりの列・従来どおりの指紋のまま)。
      intended = composeWithInsertions(base, cycle, decision).map((c, i) =>
        c.kind === 'local'
          ? { ...c.item, orderIndex: i }
          : {
              adId: c.item.id,
              ad: c.item,
              orderIndex: i,
              durationOverride: null,
              transition: 'NONE' as Transition,
              inserted: true,
            },
      );
      const insertedCount = intended.filter((it) => it.inserted).length;
      insertion = {
        active: true,
        source: decision.source,
        everyN: decision.everyN,
        adsPerBreak: decision.adsPerBreak,
        localCount: intended.length - insertedCount,
        insertedCount,
        poolSize: new Set(cycle.map((a) => a.id)).size,
      };
    }
  }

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
      // 挿入広告や周回展開で同じ素材が何度も出てくるので、報告は素材ごとに 1 回
      if (dropped.some((d) => d.adId === it.adId)) continue;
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
      inserted: it.inserted,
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
    insertion,
  };
}
