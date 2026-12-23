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
import { signMediaUrls } from './media-storage';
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
import { resolveAdBreaks, segmentsFor, type VideoSegment } from './ad-breaks';
import { isLongVideo } from './media-limits';
import {
  framingKey,
  matchesTargetOrientation,
  parseDisplayConfig,
  parseFraming,
  resolveFraming,
  type DisplayConfig,
  type ResolvedFraming,
} from './display';
import type { AdInsertionRules, TimedInsertionRules } from './ad-insertion';
import { composeByTime, timedBreakPoints } from './ad-insertion';
import { daypartsMatch, filterForNow, type DaypartSettings } from './dayparts';
import { isChainRestricted } from './facility-restriction';
import type { Ad, Campaign, MediaType, PlayerTier, Transition } from '@prisma/client';

export const SIGNED_URL_TTL_SEC = 60 * 60; // 1h
// 長尺動画はストリーミング再生 + 裏でキャッシュするので、再生中・ダウンロード中に URL が
// 切れないよう長めにする (60 分動画を遅い回線で落としても切れない長さ)。
export const LONG_SIGNED_URL_TTL_SEC = 12 * 60 * 60;

// 端末 (Web Player) が対応している機能。config 取得時に X-MatchUp-Player-Caps ヘッダで申告する。
//   segments … アイテムの startSec/endSec (動画の一部区間だけ再生) を解釈できる
//   streaming … 長尺動画をダウンロード完了を待たずに再生し、裏でキャッシュできる
// 申告の無い旧端末に長尺動画を送ると、全体をメモリに読み込もうとして止まるか、区間を無視して
// 60 分を何度も頭から流してしまう。旧端末には長尺動画を送らず dropped に回す。
export type PlayerCaps = { segments: boolean; streaming: boolean };
export const ALL_PLAYER_CAPS: PlayerCaps = { segments: true, streaming: true };
export const PLAYER_CAPS_HEADER = 'x-matchup-player-caps';

export function parsePlayerCaps(header: string | null): PlayerCaps {
  const set = new Set((header ?? '').split(',').map((s) => s.trim()));
  return { segments: set.has('segments'), streaming: set.has('streaming') };
}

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
  // 長尺動画の途中に入ったブレイク (ミッドロール) の広告なら true
  midRoll: boolean;
  // 長尺動画: 端末はダウンロードを待たずにストリーミング再生する
  streaming: boolean;
  // 長尺動画を区間に分けたとき: この区間だけ再生する (endSec null = 最後まで)
  segment: Pick<VideoSegment, 'index' | 'count' | 'startSec' | 'endSec'> | null;
  // 再生側で下げる音量 (dB)。null = 補正なし (短い動画はファイル自体を補正済み)
  gainDb: number | null;
  // 端末の比率に合わせて解決済みのはめ方 (lib/display.ts)
  framing: ResolvedFraming;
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
      // 長尺動画の途中に入れたブレイクの数 (1 ループあたり)
      midRollBreaks: number;
      // 制限モードの施設: 秒数で数える割り込み (everyN / adsPerBreak は 0)
      timed?: TimedInsertionRules;
      // 流せる広告が無く、代わりの内容 (テニスニュースなど) を流している
      filler?: boolean;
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
  // 画面の形 (はめ方の解決と、運営広告の向きの絞り込みに使う)
  displayJson: unknown;
};

// 配信意図はあるのに端末へ送れなかったアイテム。黙って捨てると
// 「エディタには出るのに端末には来ない」が無言で起きるので、必ず持ち回す。
export type DroppedItem = {
  adId: string;
  adTitle: string;
  mediaPath: string;
  // sign_failed     … ストレージに実体が無い / パス不整合で署名 URL を出せなかった
  // player_outdated … 長尺動画だが、端末のアプリが古くて長尺の再生に対応していない (RELOAD で更新)
  reason: 'sign_failed' | 'player_outdated';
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
): Promise<{ decision: InsertionDecision; rules: AdInsertionRules }> {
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
  const decision = decideInsertion(
    assumeEnabled ? { ...rules, enabled: true } : rules,
    {
      excludedPlayer: player.adInsertionExcluded,
      excludedContract: contracted > 0,
      override: parseInsertionOverride(player.adInsertionOverrideJson),
    },
    now,
  );
  return { decision, rules };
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
  display: DisplayConfig,
  now: Date,
  // filler: 代わりの内容 (InsertionAd.filler) だけを返す。通常は代わりの内容を除いて返す
  // dayparts: 渡したときは、今の時間帯に合うものだけ (制限モードの施設)
  opts: { filler?: boolean; dayparts?: DaypartSettings } = {},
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
      p.filler === (opts.filler === true) &&
      (!opts.dayparts || daypartsMatch(p.dayparts ?? [], now, opts.dayparts)) &&
      (p.tiers.length === 0 || p.tiers.includes(player.tier)) &&
      insertionPeriodState(p, now) === 'RUNNING' &&
      matchesInsertionTarget(p, myChains) &&
      // 縦向け素材を横の端末に (またはその逆に) 差し込まない
      matchesTargetOrientation(p.ad.targetOrientation, display.aspect) &&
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
  items: {
    adId: string;
    orderIndex: number;
    durationSec: number;
    mediaType: string;
    transition: string;
    startSec?: number | null;
    framing?: string;
  }[],
): string {
  // 区間 (長尺動画の分割) があるアイテムだけ開始位置を足す。区間の無い列は従来と同じ指紋になる。
  const body = items
    .map(
      (it) =>
        `${it.adId}:${it.orderIndex}:${it.durationSec}:${it.mediaType}:${it.transition}` +
        (it.startSec != null ? `@${it.startSec}` : '') +
        // はめ方を既定から変えたアイテムだけ足す (変えていない列は従来と同じ指紋)
        (it.framing ? `~${it.framing}` : ''),
    )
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
  // caps: 端末が申告した対応機能。管理画面からの再計算では「最新の端末」とみなす
  // (旧端末はそのぶん指紋が食い違い、同期状態の表示で「要更新」と分かる)。
  opts: { assumeInsertionEnabled?: boolean; caps?: PlayerCaps } = {},
): Promise<ResolvedPlaylist | null> {
  const caps = opts.caps ?? ALL_PLAYER_CAPS;
  const display = parseDisplayConfig(player.displayJson);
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

  // 掲載期間 (予約公開・掲載終了日) と流す時間帯で、今流す素材に絞る (lib/dayparts.ts)
  const [daypartSettings, restricted] = await Promise.all([
    getSetting('dayparts'),
    isChainRestricted(player.createdById),
  ]);
  const running = filterForNow(
    pl.items.filter((it) => isAdRunning(it.ad, now)),
    now,
    daypartSettings,
  );
  // 長尺動画に対応していない旧端末には長尺動画を送らない (dropped に載せて管理画面で見えるようにする)
  const outdated: DroppedItem[] = [];
  const local = running.filter((it) => {
    if (caps.streaming && caps.segments) return true;
    if (!isLongVideo(it.ad)) return true;
    if (!outdated.some((d) => d.adId === it.adId)) {
      outdated.push({
        adId: it.adId,
        adTitle: it.ad.title,
        mediaPath: it.ad.mediaUrl,
        reason: 'player_outdated',
      });
    }
    return false;
  });

  // ── 運営広告の挿入 ──
  type Intended = {
    adId: string;
    ad: AdWithCampaign;
    orderIndex: number;
    durationOverride: number | null;
    transition: Transition;
    inserted: boolean;
    midRoll: boolean;
    segment: VideoSegment | null;
    framing: ResolvedFraming;
  };
  let intended: Intended[] = local.map((it) => ({
    adId: it.adId,
    ad: it.ad,
    orderIndex: it.orderIndex,
    durationOverride: it.durationOverride,
    transition: it.transition,
    inserted: false,
    midRoll: false,
    segment: null,
    framing: resolveFraming(display, parseFraming(it.ad.framingJson), parseFraming(it.framingOverrideJson)),
  }));
  let insertion: InsertionSummary;
  const { decision, rules } = await decideInsertionFor(
    player,
    now,
    opts.assumeInsertionEnabled === true,
  );
  if (!decision.active) {
    insertion = decision;
  } else if (local.length === 0) {
    // ローカルコンテンツが無い端末を広告だけの画面にはしない
    insertion = { active: false, reason: 'NO_LOCAL' };
  } else if (restricted) {
    // 制限モードの施設: 秒数で数える割り込み。今の時間帯の広告が無ければ代わりの内容を流す
    let cycle = await loadInsertionCycle(player, display, now, { dayparts: daypartSettings });
    let filler = false;
    if (cycle.length === 0) {
      cycle = await loadInsertionCycle(player, display, now, { filler: true, dayparts: daypartSettings });
      filler = true;
    }
    if (cycle.length === 0) {
      insertion = { active: false, reason: 'NO_ADS' };
    } else {
      const t = rules.timed;
      const segCache = new Map<string, VideoSegment[] | null>();
      const composed = composeByTime(intended, cycle, {
        facilitySec: t.facilitySec,
        matchupSec: t.matchupSec,
        midRollSec: t.midRollSec,
        durationOf: (it) => it.durationOverride ?? it.ad.durationSec,
        segmentDuration: (seg: VideoSegment) => seg.durationSec,
        adDuration: (ad) => ad.durationSec,
        segmentsOf: (it) => {
          // 区間再生に対応した端末だけ。画像と、秒数を上書きした素材は分けない
          if (!caps.segments || it.ad.mediaType !== 'VIDEO' || it.durationOverride != null) return null;
          if (!segCache.has(it.adId)) {
            const pts = timedBreakPoints(it.ad.durationSec, t.midRollEverySec);
            segCache.set(it.adId, pts.length > 0 ? segmentsFor(it.ad.durationSec, pts) : null);
          }
          return segCache.get(it.adId) ?? null;
        },
      });
      intended = composed.map((c, i) =>
        c.kind === 'local'
          ? { ...c.item, orderIndex: i, segment: c.segment ?? null }
          : {
              adId: c.item.id,
              ad: c.item,
              orderIndex: i,
              durationOverride: null,
              transition: 'NONE' as Transition,
              inserted: true,
              midRoll: c.midRoll === true,
              segment: null,
              framing: resolveFraming(display, parseFraming(c.item.framingJson)),
            },
      );
      const insertedCount = intended.filter((it) => it.inserted).length;
      insertion = {
        active: true,
        source: 'BASE',
        everyN: 0,
        adsPerBreak: 0,
        localCount: intended.length - insertedCount,
        insertedCount,
        poolSize: new Set(cycle.map((a) => a.id)).size,
        midRollBreaks: new Set(
          intended.filter((it) => it.segment && it.segment.index > 0).map((it) => it.orderIndex),
        ).size,
        timed: t,
        filler,
      };
    }
  } else {
    const cycle = await loadInsertionCycle(player, display, now);
    if (cycle.length === 0) {
      insertion = { active: false, reason: 'NO_ADS' };
    } else {
      const base = intended;
      // 長尺動画は自然な切れ目で区間に分け、区間のあいだに広告をはさむ (ミッドロール)。
      // 区間分けは広告が実際に入るときだけ。広告の無い端末では 1 本のまま流す。
      const segCache = new Map<string, VideoSegment[] | null>();
      const midRoll = rules.midRoll.enabled
        ? {
            adsPerBreak: rules.midRoll.adsPerBreak,
            segmentsOf: (it: Intended): VideoSegment[] | null => {
              if (!isLongVideo(it.ad) || it.durationOverride != null) return null;
              if (!segCache.has(it.adId)) {
                const breaks = resolveAdBreaks(it.ad, rules.midRoll).map((b) => b.t);
                segCache.set(it.adId, breaks.length > 0 ? segmentsFor(it.ad.durationSec, breaks) : null);
              }
              return segCache.get(it.adId) ?? null;
            },
          }
        : undefined;
      // 挿入が効いているときだけ orderIndex を合成後の位置に振り直す
      // (挿入なしの端末は従来どおりの列・従来どおりの指紋のまま)。
      intended = composeWithInsertions(base, cycle, decision, undefined, midRoll).map((c, i) =>
        c.kind === 'local'
          ? { ...c.item, orderIndex: i, segment: c.segment ?? null }
          : {
              adId: c.item.id,
              ad: c.item,
              orderIndex: i,
              durationOverride: null,
              transition: 'NONE' as Transition,
              inserted: true,
              midRoll: c.midRoll === true,
              segment: null,
              framing: resolveFraming(display, parseFraming(c.item.framingJson)),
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
        midRollBreaks: new Set(
          intended.filter((it) => it.segment && it.segment.index > 0).map((it) => it.orderIndex),
        ).size,
      };
    }
  }

  const fingerprint = fingerprintOf(
    pl.id,
    intended.map((it) => ({
      adId: it.adId,
      orderIndex: it.orderIndex,
      durationSec: it.segment?.durationSec ?? it.durationOverride ?? it.ad.durationSec,
      mediaType: it.ad.mediaType,
      transition: it.transition,
      startSec: it.segment?.startSec ?? null,
      framing: framingKey(it.framing),
    })),
  );

  // 署名は一括発行。1件ずつ createSignedUrl を呼ぶと素材数ぶん HTTP 往復が出るうえ、
  // 個別の失敗理由も拾えなかった。
  // 長尺動画だけ有効期限を長くする (TTL は一括発行の単位なので 2 回に分ける)。
  const longPaths = new Set(intended.filter((it) => isLongVideo(it.ad)).map((it) => it.ad.mediaUrl));
  const allPaths = Array.from(new Set(intended.map((it) => it.ad.mediaUrl)));
  const signedByPath = new Map<string, string | null>();
  const batches: [string[], number][] = [
    [allPaths.filter((p) => !longPaths.has(p)), SIGNED_URL_TTL_SEC],
    [allPaths.filter((p) => longPaths.has(p)), LONG_SIGNED_URL_TTL_SEC],
  ];
  for (const [paths, ttl] of batches) {
    if (paths.length === 0) continue;
    for (const [p, url] of await signMediaUrls(paths, ttl)) signedByPath.set(p, url);
  }

  const items: ResolvedItem[] = [];
  const dropped: DroppedItem[] = [...outdated];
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
      durationSec: it.segment?.durationSec ?? it.durationOverride ?? it.ad.durationSec,
      orderIndex: it.orderIndex,
      transition: it.transition,
      inserted: it.inserted,
      midRoll: it.midRoll,
      streaming: isLongVideo(it.ad),
      segment: it.segment
        ? {
            index: it.segment.index,
            count: it.segment.count,
            startSec: it.segment.startSec,
            endSec: it.segment.endSec,
          }
        : null,
      gainDb: isLongVideo(it.ad) ? (it.ad.playbackGainDb ?? null) : null,
      framing: it.framing,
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
