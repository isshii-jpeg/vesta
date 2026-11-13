// 長尺動画のミッドロール (動画の途中に入れる運営広告) — 切れ目の候補づくりと選び方。
//
// YouTube の自動ミッドロールと同じ発想で、「話の途中でぶつ切りにしない」位置を探す:
//   - 無音        … 話や BGM が途切れている (いちばん効く)
//   - シーン転換  … 画が大きく切り替わった (キーフレーム間の差分)
//   - 暗転        … 黒画面 (章の区切りに多い)
// 無音の中にシーン転換や暗転が重なる位置が最も自然な切れ目。
//
// 解析 (ffmpeg) は lib/media-analysis.ts、配信時の合成は lib/player-config.ts。
// ここは DB にも ffmpeg にも触らない純粋関数だけ (管理画面のクライアントからも import する)。

import { z } from 'zod';

// ── 全体ルール (adInsertion.rules.midRoll) ──────────────────────

export const MidRollRulesSchema = z.object({
  // 長尺動画の途中に広告を入れるか。挿入の全体スイッチ (rules.enabled) が OFF なら、これが ON でも入らない。
  enabled: z.boolean().default(true),
  // 何分おきを目安に入れるか。実際の位置は目安の前後で自然な切れ目を探す。
  intervalMin: z.number().int().min(3).max(60).default(10),
  // 1 回のブレイクで流す広告の本数
  adsPerBreak: z.number().int().min(1).max(5).default(1),
});
export type MidRollRules = z.infer<typeof MidRollRulesSchema>;

export const DEFAULT_MID_ROLL_RULES: MidRollRules = { enabled: true, intervalMin: 10, adsPerBreak: 1 };

// ── 候補 ───────────────────────────────────────────────────────

export type BreakKind = 'silence' | 'scene' | 'black';

export type BreakCandidate = {
  t: number; // 秒
  score: number; // 大きいほど自然な切れ目
  kinds: BreakKind[];
};

export const BreakCandidateSchema = z.object({
  t: z.number().nonnegative(),
  score: z.number(),
  kinds: z.array(z.enum(['silence', 'scene', 'black'])),
});

export function parseBreakCandidates(raw: unknown): BreakCandidate[] {
  const r = z.array(BreakCandidateSchema).safeParse(raw);
  return r.success ? r.data : [];
}

// 手動指定 (Ad.adBreaksOverrideJson)。null = 自動、[] = CM を入れない。
export function parseBreakOverride(raw: unknown): number[] | null {
  if (raw === null || raw === undefined) return null;
  const r = z.array(z.number().nonnegative()).safeParse(raw);
  return r.success ? r.data : null;
}

export type AnalysisSignals = {
  durationSec: number;
  silences: [number, number][]; // [開始, 終了]
  sceneCuts: { t: number; score: number }[]; // score: ffmpeg の scene 値 0..1
  blacks: [number, number][];
};

// 冒頭と末尾のこの範囲には切れ目を置かない (始まってすぐ / 終わる直前の広告は不自然)
const EDGE_GUARD_SEC = 30;
const MIN_SILENCE_SEC = 0.4;
const NEAR_SEC = 0.6;
const MERGE_SEC = 2;
const MAX_CANDIDATES = 400;

const round1 = (n: number) => Math.round(n * 10) / 10;

export function buildBreakCandidates(sig: AnalysisSignals): BreakCandidate[] {
  const raw: BreakCandidate[] = [];
  const cutsIn = (lo: number, hi: number) => sig.sceneCuts.filter((c) => c.t >= lo && c.t <= hi);
  const blackIn = (lo: number, hi: number) => sig.blacks.find(([s, e]) => e >= lo && s <= hi);

  for (const [s, e] of sig.silences) {
    const len = e - s;
    if (len < MIN_SILENCE_SEC) continue;
    let t = (s + e) / 2;
    let score = 1 + Math.min(len, 2) / 2; // 1..2: 長い無音ほど区切りらしい
    const kinds: BreakKind[] = ['silence'];
    const cuts = cutsIn(s - NEAR_SEC, e + NEAR_SEC);
    if (cuts.length > 0) {
      const best = cuts.reduce((a, b) => (b.score > a.score ? b : a));
      t = Math.min(Math.max(best.t, s), e);
      score += 2 + best.score;
      kinds.push('scene');
    }
    const black = blackIn(s - NEAR_SEC, e + NEAR_SEC);
    if (black) {
      if (cuts.length === 0) t = Math.min(Math.max((black[0] + black[1]) / 2, s), e);
      score += 1.5;
      kinds.push('black');
    }
    raw.push({ t, score, kinds });
  }

  // 無音を伴わない暗転 (BGM が鳴り続けるタイトル切替など)
  for (const [s, e] of sig.blacks) {
    if (raw.some((c) => c.t >= s - NEAR_SEC && c.t <= e + NEAR_SEC)) continue;
    const cuts = cutsIn(s - NEAR_SEC, e + NEAR_SEC);
    raw.push({
      t: (s + e) / 2,
      score: 1.2 + (cuts.length > 0 ? 0.5 : 0),
      kinds: cuts.length > 0 ? ['black', 'scene'] : ['black'],
    });
  }

  // 音が続いている中のシーン転換は弱い候補 (はっきりした転換だけ)
  for (const c of sig.sceneCuts) {
    if (c.score < 0.5) continue;
    if (raw.some((r) => Math.abs(r.t - c.t) <= NEAR_SEC)) continue;
    raw.push({ t: c.t, score: c.score * 0.8, kinds: ['scene'] });
  }

  const inRange = raw.filter(
    (c) => c.t >= EDGE_GUARD_SEC && c.t <= sig.durationSec - EDGE_GUARD_SEC,
  );

  // 近接する候補はスコアの高い方だけ残す
  inRange.sort((a, b) => b.score - a.score);
  const kept: BreakCandidate[] = [];
  for (const c of inRange) {
    if (kept.some((k) => Math.abs(k.t - c.t) < MERGE_SEC)) continue;
    kept.push({ t: round1(c.t), score: Math.round(c.score * 100) / 100, kinds: c.kinds });
    if (kept.length >= MAX_CANDIDATES) break;
  }
  return kept.sort((a, b) => a.t - b.t);
}

// ── 選び方 ─────────────────────────────────────────────────────

// これ以上のスコアなら「自然な切れ目」とみなす (無音 + シーン転換/暗転)
export const NATURAL_SCORE = 2.5;

export type ChosenBreak = {
  t: number;
  // true = 候補から選べた / false = 近くに切れ目が無く目安の位置で切った
  natural: boolean;
  kinds: BreakKind[];
  source: 'auto' | 'manual';
};

export type BreakPlanOptions = {
  intervalSec: number;
};

// 目安の間隔ごとに、その前後で最も自然な候補を選ぶ。
// 位置が目安から離れるほど少し減点する (極端に間隔が偏らないように)。
export function chooseAdBreaks(
  durationSec: number,
  candidates: BreakCandidate[],
  opts: BreakPlanOptions,
): ChosenBreak[] {
  const interval = Math.max(60, opts.intervalSec);
  // 最後のブレイクのあとに最低これだけ本編を残す (終わり際の広告は入れない)
  const tailGuard = Math.max(EDGE_GUARD_SEC, interval * 0.4);
  const window = Math.min(180, interval * 0.3);
  const out: ChosenBreak[] = [];
  let prev = 0;
  for (;;) {
    const target = prev + interval;
    const limit = durationSec - tailGuard;
    if (target > limit + window) break;
    const pick = (lo: number, hi: number, w: number) => {
      let best: BreakCandidate | null = null;
      let bestVal = -Infinity;
      for (const c of candidates) {
        if (c.t < lo || c.t > hi) continue;
        const val = c.score - Math.abs(c.t - target) / w;
        if (val > bestVal) {
          bestVal = val;
          best = c;
        }
      }
      return best;
    };
    const lo = Math.max(prev + interval * 0.5, target - window);
    const hi = Math.min(target + window, limit);
    let best = lo <= hi ? pick(lo, hi, window) : null;
    // 目安の近くに「自然な」候補が無ければ、範囲を広げて探す
    if (!best || best.score < NATURAL_SCORE) {
      const wide = pick(prev + interval * 0.5, Math.min(prev + interval * 1.5, limit), interval);
      if (wide && (!best || wide.score >= NATURAL_SCORE)) best = wide;
    }
    if (best) {
      out.push({ t: best.t, natural: best.score >= NATURAL_SCORE, kinds: best.kinds, source: 'auto' });
      prev = best.t;
    } else {
      if (target > limit) break;
      out.push({ t: round1(target), natural: false, kinds: [], source: 'auto' });
      prev = target;
    }
  }
  return out;
}

// 実際に使う CM 位置。手動指定があればそれ、なければ候補から自動で選ぶ。
// 端に寄りすぎた位置と、30 秒未満で連続する位置は落とす。
export function resolveAdBreaks(
  ad: { durationSec: number; breakCandidatesJson: unknown; adBreaksOverrideJson: unknown },
  rules: Pick<MidRollRules, 'intervalMin'>,
): ChosenBreak[] {
  const manual = parseBreakOverride(ad.adBreaksOverrideJson);
  if (manual !== null) {
    const sorted = [...manual].sort((a, b) => a - b);
    const out: ChosenBreak[] = [];
    for (const t of sorted) {
      if (t < 5 || t > ad.durationSec - 5) continue;
      if (out.length > 0 && t - out[out.length - 1]!.t < 30) continue;
      out.push({ t: round1(t), natural: true, kinds: [], source: 'manual' });
    }
    return out;
  }
  return chooseAdBreaks(ad.durationSec, parseBreakCandidates(ad.breakCandidatesJson), {
    intervalSec: rules.intervalMin * 60,
  });
}

// ── 分割 ───────────────────────────────────────────────────────

export type VideoSegment = {
  index: number;
  count: number;
  startSec: number;
  // 最後の区間は null (動画の終わりまで = ended イベントで終わる)
  endSec: number | null;
  durationSec: number;
};

export function segmentsFor(durationSec: number, breaks: number[]): VideoSegment[] {
  const points = [0, ...breaks.filter((t) => t > 0 && t < durationSec), durationSec];
  const count = points.length - 1;
  const segs: VideoSegment[] = [];
  for (let i = 0; i < count; i++) {
    const start = points[i]!;
    const end = points[i + 1]!;
    const last = i === count - 1;
    segs.push({
      index: i,
      count,
      startSec: start,
      endSec: last ? null : end,
      durationSec: Math.max(1, Math.ceil(end - start)),
    });
  }
  return segs;
}
