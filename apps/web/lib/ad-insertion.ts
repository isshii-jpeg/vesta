// 運営広告の挿入 — 頻度ルールの評価と、プレイリストへの合成。
//
// ローカル管理者が組んだプレイリストの合間に、運営側の広告 (InsertionAd プール) を
// サーバ側で差し込む。合成結果は /api/player/config がそのまま端末に配るので、
// 端末側 (Web Player / Android) には挿入の概念が無く、変更も要らない。
//
// ここは DB に触らない純粋関数だけを置く (管理画面のクライアント側からも import する)。
// DB からの読み出しと合成の呼び出しは lib/player-config.ts にある。
//
// 頻度の決まり方 (上が優先):
//   1. 除外        … 端末フラグ (Player.adInsertionExcluded) または担当ローカル管理者 /
//                    担当店舗管理者の契約フラグ (User.adFreeContract)。挿入しない。
//   2. 全体スイッチ … rules.enabled が false なら誰にも挿入しない。
//   3. 端末の上書き … Player.adInsertionOverrideJson に everyN があればそれ。
//   4. 時間帯ルール … rules.timeBands のうち現在時刻 (JST) にマッチする先頭。
//   5. 基本ルール   … rules.everyN / rules.adsPerBreak。

import { z } from 'zod';
import { DEFAULT_MID_ROLL_RULES, MidRollRulesSchema } from './ad-breaks';

const EveryN = z.number().int().min(1).max(50);
const AdsPerBreak = z.number().int().min(1).max(5);

// fromHour <= toHour なら同日内、fromHour > toHour なら overnight (playlist-slots と同じ)。
export const InsertionBandSchema = z.object({
  fromHour: z.number().int().min(0).max(24),
  toHour: z.number().int().min(0).max(24),
  // 0 = この時間帯は挿入しない
  everyN: z.number().int().min(0).max(50),
  adsPerBreak: AdsPerBreak.default(1),
});
export type InsertionBand = z.infer<typeof InsertionBandSchema>;

export const AdInsertionRulesSchema = z.object({
  // 全体スイッチ。既定は無効 (デプロイしただけでは誰の配信内容も変わらない)。
  enabled: z.boolean().default(false),
  // ローカルコンテンツ everyN 本ごとに、広告を adsPerBreak 本はさむ。
  everyN: EveryN.default(3),
  adsPerBreak: AdsPerBreak.default(1),
  timeBands: z.array(InsertionBandSchema).max(12).default([]),
  // 長尺動画の途中 (自然な切れ目) に入れる広告。lib/ad-breaks.ts。
  // 既存の保存値には無いので default で補う。
  midRoll: MidRollRulesSchema.default(DEFAULT_MID_ROLL_RULES),
  // 制限モードの施設 (lib/facility-restriction.ts) の端末で使う、秒数で数える割り込み。
  // 施設の内容が facilitySec 流れるごとに、MatchUp の枠を matchupSec 入れる。
  // 長い動画 (midRollEverySec より長い動画) は midRollEverySec ごとに止めて midRollSec 入れ、続きから流す。
  timed: z
    .object({
      facilitySec: z.number().int().min(5).max(600).default(30),
      matchupSec: z.number().int().min(5).max(300).default(15),
      midRollEverySec: z.number().int().min(30).max(1800).default(120),
      midRollSec: z.number().int().min(5).max(300).default(60),
    })
    .default({}),
});
export type AdInsertionRules = z.infer<typeof AdInsertionRulesSchema>;

export const DEFAULT_AD_INSERTION_RULES: AdInsertionRules = {
  enabled: false,
  everyN: 3,
  adsPerBreak: 1,
  timeBands: [],
  midRoll: DEFAULT_MID_ROLL_RULES,
  timed: { facilitySec: 30, matchupSec: 15, midRollEverySec: 120, midRollSec: 60 },
};
export type TimedInsertionRules = AdInsertionRules['timed'];

// 端末個別の上書き。everyN が無ければ「上書きなし」。
export const AdInsertionOverrideSchema = z.object({
  everyN: EveryN.optional(),
  adsPerBreak: AdsPerBreak.optional(),
});
export type AdInsertionOverride = z.infer<typeof AdInsertionOverrideSchema>;

export function parseInsertionOverride(raw: unknown): AdInsertionOverride {
  const r = AdInsertionOverrideSchema.safeParse(raw ?? {});
  return r.success ? r.data : {};
}

export type InsertionFrequency = { everyN: number; adsPerBreak: number };

export type InsertionOffReason =
  | 'EXCLUDED_PLAYER' // 端末フラグで除外
  | 'EXCLUDED_CONTRACT' // 担当ローカル管理者 / 店舗管理者の契約で除外
  | 'DISABLED' // 全体スイッチ OFF
  | 'BAND_OFF' // 時間帯ルールで「挿入しない」
  | 'NO_ADS' // 今この端末に出せる広告がプールに無い
  | 'NO_LOCAL'; // ローカルコンテンツが 0 件 (広告だけの画面にはしない)

export type InsertionDecision =
  | { active: false; reason: InsertionOffReason }
  | ({ active: true; source: 'OVERRIDE' | 'BAND' | 'BASE' } & InsertionFrequency);

export const INSERTION_OFF_LABEL: Record<InsertionOffReason, string> = {
  EXCLUDED_PLAYER: 'この端末は除外設定',
  EXCLUDED_CONTRACT: '担当の管理者が「自社コンテンツのみ」契約',
  DISABLED: '全体スイッチが OFF',
  BAND_OFF: '現在の時間帯は挿入しない設定',
  NO_ADS: '今この端末に出せる広告がない',
  NO_LOCAL: '配信内容が空',
};

export const INSERTION_SOURCE_LABEL: Record<'OVERRIDE' | 'BAND' | 'BASE', string> = {
  OVERRIDE: '端末の個別設定',
  BAND: '時間帯ルール',
  BASE: '基本ルール',
};

function jstHour(now: Date): number {
  return new Date(now.getTime() + 9 * 60 * 60 * 1000).getUTCHours();
}

export function currentBand(bands: InsertionBand[], now: Date = new Date()): InsertionBand | null {
  const hour = jstHour(now);
  for (const b of bands) {
    const match =
      b.fromHour <= b.toHour
        ? hour >= b.fromHour && hour < b.toHour
        : hour >= b.fromHour || hour < b.toHour;
    if (match) return b;
  }
  return null;
}

export function decideInsertion(
  rules: AdInsertionRules,
  target: {
    excludedPlayer: boolean;
    excludedContract: boolean;
    override: AdInsertionOverride;
  },
  now: Date = new Date(),
): InsertionDecision {
  // 除外は全体スイッチより先に見る。契約上の除外は、全体設定がどうであれ
  // 「この端末は対象外」と管理画面に出したい。
  if (target.excludedPlayer) return { active: false, reason: 'EXCLUDED_PLAYER' };
  if (target.excludedContract) return { active: false, reason: 'EXCLUDED_CONTRACT' };
  if (!rules.enabled) return { active: false, reason: 'DISABLED' };

  if (target.override.everyN) {
    return {
      active: true,
      source: 'OVERRIDE',
      everyN: target.override.everyN,
      adsPerBreak: target.override.adsPerBreak ?? rules.adsPerBreak,
    };
  }
  const band = currentBand(rules.timeBands, now);
  if (band) {
    if (band.everyN === 0) return { active: false, reason: 'BAND_OFF' };
    return { active: true, source: 'BAND', everyN: band.everyN, adsPerBreak: band.adsPerBreak };
  }
  return { active: true, source: 'BASE', everyN: rules.everyN, adsPerBreak: rules.adsPerBreak };
}

// 重みつきの出現順 1 周ぶん (長さ = 重みの合計)。
// smooth weighted round-robin なので、重み 3:1 でも A A A B ではなく A A B A のように
// 同じ広告が固まらない。入力順が同じなら結果も常に同じ (配信内容の指紋を揺らさないため)。
export function weightedCycle<T>(entries: { item: T; weight: number }[]): T[] {
  const pool = entries.filter((e) => e.weight > 0);
  const total = pool.reduce((sum, e) => sum + e.weight, 0);
  const state = pool.map((e) => ({ ...e, current: 0 }));
  const out: T[] = [];
  for (let i = 0; i < total; i++) {
    let pick = state[0]!;
    for (const s of state) {
      s.current += s.weight;
      if (s.current > pick.current) pick = s;
    }
    pick.current -= total;
    out.push(pick.item);
  }
  return out;
}

// 合成後の 1 ループの上限。端末はこのリストを先頭から繰り返すだけなので、
// 広告のローテーションを 1 周させるにはローカルコンテンツを何周か展開して持たせる
// 必要がある。きれいに割り切れる長さがこれを超える場合は、周回の切れ目で打ち切る
// (ループの継ぎ目で広告の間隔が少しだけ伸びる)。
export const MAX_COMPOSED_ITEMS = 200;

export type Composed<L, A, S = never> =
  | { kind: 'local'; item: L; segment?: S }
  | { kind: 'ad'; item: A; midRoll?: boolean };

// 長尺動画のミッドロール。segmentsOf が 2 区間以上を返したローカルアイテムは、区間ごとに
// 分けて並べ、区間の切れ目ごとに adsPerBreak 本の広告をはさむ。広告のローテーションは
// 通常の挿入と同じ列 (adCycle) を共有する。長尺動画は everyN の数え方では 1 本と数える。
export type MidRollPlan<L, S> = {
  segmentsOf: (item: L) => S[] | null;
  adsPerBreak: number;
};

// local を everyN 本流すごとに adCycle から adsPerBreak 本をはさんだ 1 ループを作る。
// local か adCycle が空なら local をそのまま返す。
export function composeWithInsertions<L, A, S = never>(
  local: L[],
  adCycle: A[],
  freq: InsertionFrequency,
  maxItems: number = MAX_COMPOSED_ITEMS,
  midRoll?: MidRollPlan<L, S>,
): Composed<L, A, S>[] {
  const asLocal = (item: L): Composed<L, A, S> => ({ kind: 'local', item });
  if (local.length === 0 || adCycle.length === 0 || freq.everyN < 1) return local.map(asLocal);

  const out: Composed<L, A, S>[] = [];
  let sinceBreak = 0;
  let adIdx = 0;
  let passes = 0;
  const pushAds = (n: number, mid: boolean) => {
    for (let j = 0; j < n; j++) {
      out.push(
        mid
          ? { kind: 'ad', item: adCycle[adIdx % adCycle.length]!, midRoll: true }
          : { kind: 'ad', item: adCycle[adIdx % adCycle.length]! },
      );
      adIdx++;
    }
  };
  for (;;) {
    for (const item of local) {
      const segs = midRoll?.segmentsOf(item) ?? null;
      if (segs && segs.length > 1) {
        segs.forEach((segment, i) => {
          out.push({ kind: 'local', item, segment });
          if (i < segs.length - 1) pushAds(midRoll!.adsPerBreak, true);
        });
      } else {
        out.push(asLocal(item));
      }
      sinceBreak++;
      if (sinceBreak === freq.everyN) {
        pushAds(freq.adsPerBreak, false);
        sinceBreak = 0;
      }
    }
    passes++;
    // 間隔も広告ローテーションも周回の頭に戻った = このまま繰り返して継ぎ目が出ない
    if (sinceBreak === 0 && adIdx % adCycle.length === 0) break;
    // もう 1 周展開すると上限を超える。広告が 1 本も入っていない間は続ける
    // (everyN がプレイリスト長より大きいと、最初の数周は広告が入らない)。
    if (adIdx > 0 && out.length + out.length / passes > maxItems) break;
    if (out.length >= maxItems * 2) break;
  }
  return out;
}

// ── 秒数で数える割り込み (制限モードの施設) ─────────────────────────
//
// 施設の内容を流した秒数を足していき、facilitySec に達したら MatchUp の枠を matchupSec 以上に
// なるまで (最低 1 本) はさむ。素材が 1 枚だけでも、くり返し流した秒数を足して数える
// (1 ループの中で施設の素材を何周か展開する)。
// 長い動画は segmentsOf が返す区間ごとに並べ、区間の切れ目で midRollSec 分の枠をはさむ
// (区間の切れ目で秒数の数え直しをする)。広告のローテーションは通常の枠と共有する。
export type TimedComposePlan<L, A, S> = {
  facilitySec: number;
  matchupSec: number;
  midRollSec: number;
  durationOf: (item: L) => number;
  segmentDuration: (seg: S) => number;
  adDuration: (ad: A) => number;
  segmentsOf: (item: L) => S[] | null;
};

export function composeByTime<L, A, S>(
  local: L[],
  adCycle: A[],
  plan: TimedComposePlan<L, A, S>,
  maxItems: number = MAX_COMPOSED_ITEMS,
): Composed<L, A, S>[] {
  if (local.length === 0 || adCycle.length === 0) return local.map((item) => ({ kind: 'local', item }));
  const out: Composed<L, A, S>[] = [];
  let sinceSec = 0;
  let adIdx = 0;
  let passes = 0;
  const pushBreak = (targetSec: number, mid: boolean) => {
    let sec = 0;
    // 最低 1 本。極端に短い素材ばかりでも 1 回のブレイクは 20 本までにする
    for (let n = 0; n < 20 && (n === 0 || sec < targetSec); n++) {
      const ad = adCycle[adIdx % adCycle.length]!;
      out.push(mid ? { kind: 'ad', item: ad, midRoll: true } : { kind: 'ad', item: ad });
      sec += Math.max(1, plan.adDuration(ad));
      adIdx++;
    }
  };
  for (;;) {
    for (const item of local) {
      const segs = plan.segmentsOf(item);
      if (segs && segs.length > 1) {
        segs.forEach((segment, i) => {
          out.push({ kind: 'local', item, segment });
          if (i < segs.length - 1) {
            pushBreak(plan.midRollSec, true);
            sinceSec = 0;
          } else {
            sinceSec += plan.segmentDuration(segment);
          }
        });
      } else {
        out.push({ kind: 'local', item });
        sinceSec += Math.max(1, plan.durationOf(item));
      }
      if (sinceSec >= plan.facilitySec) {
        pushBreak(plan.matchupSec, false);
        sinceSec = 0;
      }
    }
    passes++;
    // 広告が一巡したところで 1 ループを閉じる (ループの継ぎ目で数えかけの秒数は捨てる。最大で facilitySec 未満の誤差)
    if (adIdx > 0 && adIdx % adCycle.length === 0) break;
    // 次の周回を足すと上限を超えるなら、ここで閉じる
    if (adIdx > 0 && out.length + out.length / passes > maxItems) break;
    if (out.length >= maxItems) break;
  }
  return out;
}

// 長い動画を everySec ごとの区間に分ける位置 (秒)。everySec 以下の動画は分けない
export function timedBreakPoints(durationSec: number, everySec: number): number[] {
  const pts: number[] = [];
  // 最後の区間が短すぎない (10 秒未満で終わらない) ように切る
  for (let t = everySec; t < durationSec - 10; t += everySec) pts.push(t);
  return pts;
}

export function describeTimed(t: TimedInsertionRules): string {
  return `施設の内容 ${t.facilitySec} 秒ごとに MatchUp の枠 ${t.matchupSec} 秒`;
}

// 管理画面の表示用: 「3 本ごとに 1 本」
export function describeFrequency(f: InsertionFrequency): string {
  return `コンテンツ ${f.everyN} 本ごとに広告 ${f.adsPerBreak} 本`;
}

// 管理画面の表示用: 再生本数に占める広告の割合 (%)。尺ではなく本数ベース。
export function adSharePercent(f: InsertionFrequency): number {
  return Math.round((f.adsPerBreak / (f.everyN + f.adsPerBreak)) * 100);
}

export function describeBand(b: InsertionBand): string {
  const range = `${String(b.fromHour).padStart(2, '0')}:00-${String(b.toHour).padStart(2, '0')}:00`;
  return b.everyN === 0 ? `${range} 挿入しない` : `${range} ${describeFrequency(b)}`;
}

// ── 挿入広告ごとの掲載期間とチェーン指定 ──────────────────────────
//
// 「チェーン」= ローカル管理者。端末がどのチェーンに属するかは
// Player.createdById (ローカル管理者が作った端末) と、担当店舗管理者の parentAdminId から決まる。
// 1 台が複数チェーンに属することは通常ないが、データ上ありうるので集合で扱う。

export type InsertionTargetMode = 'ALL' | 'INCLUDE' | 'EXCLUDE';

export type InsertionPlacement = {
  startAt: Date | null;
  endAt: Date | null;
  targetMode: InsertionTargetMode;
  targetAdminIds: string[];
};

export type InsertionPeriodState = 'SCHEDULED' | 'RUNNING' | 'ENDED';

export function insertionPeriodState(
  p: Pick<InsertionPlacement, 'startAt' | 'endAt'>,
  now: Date = new Date(),
): InsertionPeriodState {
  if (p.startAt && now < p.startAt) return 'SCHEDULED';
  if (p.endAt && now >= p.endAt) return 'ENDED';
  return 'RUNNING';
}

export function matchesInsertionTarget(
  p: Pick<InsertionPlacement, 'targetMode' | 'targetAdminIds'>,
  playerChainIds: ReadonlySet<string>,
): boolean {
  if (p.targetMode === 'ALL') return true;
  const hit = p.targetAdminIds.some((id) => playerChainIds.has(id));
  return p.targetMode === 'INCLUDE' ? hit : !hit;
}

// 端末が属するチェーン (ローカル管理者 id) の集合。
export function playerChainIds(player: {
  createdBy: { id: string; role: string; parentAdminId: string | null } | null;
  editorParentAdminIds: (string | null)[];
}): Set<string> {
  const ids = new Set<string>();
  const c = player.createdBy;
  if (c?.role === 'LOCAL_ADMIN') ids.add(c.id);
  if (c?.role === 'EDITOR' && c.parentAdminId) ids.add(c.parentAdminId);
  for (const id of player.editorParentAdminIds) if (id) ids.add(id);
  return ids;
}

// 日本時間での表示 (例: 11/8(土) 00:00)
export function formatJst(d: Date): string {
  const j = new Date(d.getTime() + 9 * 60 * 60 * 1000);
  const wd = '日月火水木金土'[j.getUTCDay()];
  const hh = String(j.getUTCHours()).padStart(2, '0');
  const mm = String(j.getUTCMinutes()).padStart(2, '0');
  return `${j.getUTCFullYear()}/${j.getUTCMonth() + 1}/${j.getUTCDate()}(${wd}) ${hh}:${mm}`;
}

export function describePeriod(p: Pick<InsertionPlacement, 'startAt' | 'endAt'>): string {
  if (!p.startAt && !p.endAt) return '期間指定なし';
  return `${p.startAt ? formatJst(p.startAt) : ''} 〜 ${p.endAt ? formatJst(p.endAt) : ''}`;
}

// <input type="datetime-local"> 用 (日本時間)。"2026-11-08T00:00" ⇔ Date
export function toJstInputValue(d: Date | null): string {
  if (!d) return '';
  return new Date(d.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 16);
}

export function parseJstInputValue(v: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return null;
  return new Date(`${v}:00+09:00`);
}
