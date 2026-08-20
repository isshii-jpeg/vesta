// 「この端末設定に対して、いま何度を出すべきか」を決める唯一の場所。
//
// 以前は同じ計算が 3 か所 (player config API / WBGT ダッシュボード / 端末詳細) に
// コピーされていた。取得元を切り替えられるようにするにあたって、切替判定が 3 か所に
// 散ると必ずズレるのでここへ集約した。取得元を足すときもここだけ見ればよい。
//
// 解決ルール (取得元によらず共通):
//   - 観測点コードの指定あり → その地点の直近値
//   - 指定なし               → 都道府県内の最新バッチの最大値 (安全側)
//   - 3 時間より古い値しか無い → null (= 表示しない)

import { prisma } from './prisma';
import {
  PREFECTURE_TO_PREF_CDS,
  WBGT_SOURCE_META,
  activeSpotCode,
  levelFromC,
  LEVEL_LABEL,
  type Prefecture,
  type WbgtConfig,
  type WbgtLevel,
  type WbgtSourceId,
} from './wbgt';
import { sourceForPrefecture } from './wbgt-source';

// これより古い値は「今の暑さ」として出さない。
const STALE_AFTER_MS = 3 * 60 * 60 * 1000;

export type ResolvedWbgt = {
  source: WbgtSourceId;
  /** バッジに焼く出典表記 */
  creditText: string;
  /** 観測点指定モードなら地点名。都道府県最大値モードなら null */
  spotName: string | null;
  /** 管理画面の「参照元」列に出す説明 (例: "新宿区 / 東京暑さマップ") */
  label: string;
  wbgtC: number;
  level: WbgtLevel;
  levelLabel: string;
  measuredAt: Date;
};

function build(
  source: WbgtSourceId,
  prefecture: Prefecture,
  spotName: string | null,
  wbgtC: number,
  measuredAt: Date,
): ResolvedWbgt {
  const rounded = Math.round(wbgtC * 10) / 10;
  const level = levelFromC(rounded);
  const meta = WBGT_SOURCE_META[source];
  return {
    source,
    creditText: meta.credit,
    spotName,
    label: spotName ? `${spotName} / ${meta.provider}` : `${prefecture} 内最大値 / ${meta.provider}`,
    wbgtC: rounded,
    level,
    levelLabel: LEVEL_LABEL[level],
    measuredAt,
  };
}

// 最新 measuredAt のバッチだけを取り出して最大値を返す。
// 地点ごとに観測時刻がずれるので、単純な max では古い値を掴むことがある。
function maxOfLatestBatch(
  samples: { measuredAt: Date; wbgtC: number }[],
): { wbgtC: number; measuredAt: Date } | null {
  if (samples.length === 0) return null;
  let latestAt = samples[0]!.measuredAt;
  for (const s of samples) if (s.measuredAt > latestAt) latestAt = s.measuredAt;
  const batch = samples.filter((s) => s.measuredAt.getTime() === latestAt.getTime());
  return { wbgtC: Math.max(...batch.map((s) => s.wbgtC)), measuredAt: latestAt };
}

// ── 単発解決 (player config API / 端末詳細) ─────────────────
//
// 端末 1 台分だけを解く。全サンプルを読まずに済むよう絞り込んでクエリする。
export async function resolveWbgt(
  cfg: WbgtConfig,
  tokyoSource: WbgtSourceId,
  now: Date = new Date(),
): Promise<ResolvedWbgt | null> {
  if (!cfg.prefecture) return null;
  const prefecture = cfg.prefecture;
  const source = sourceForPrefecture(prefecture, tokyoSource);
  const cutoff = new Date(now.getTime() - STALE_AFTER_MS);
  const spotCode = activeSpotCode(cfg, source);

  if (spotCode !== null) {
    const sample = await prisma.wbgtSample.findFirst({
      where: { wbgtNo: spotCode, source, measuredAt: { gte: cutoff } },
      orderBy: { measuredAt: 'desc' },
    });
    if (!sample) return null;
    const spot = await prisma.wbgtSpot.findFirst({
      where: { wbgtNo: spotCode, source },
      select: { spotName: true },
    });
    return build(source, prefecture, spot?.spotName ?? `観測点 #${spotCode}`, sample.wbgtC, sample.measuredAt);
  }

  const samples = await prisma.wbgtSample.findMany({
    where: {
      source,
      prefCd: { in: PREFECTURE_TO_PREF_CDS[prefecture] },
      measuredAt: { gte: cutoff },
    },
    orderBy: { measuredAt: 'desc' },
    take: 400,
  });
  const picked = maxOfLatestBatch(samples);
  if (!picked) return null;
  return build(source, prefecture, null, picked.wbgtC, picked.measuredAt);
}

// ── 一括解決 (WBGT ダッシュボード) ──────────────────────────
//
// 端末ごとにクエリすると N+1 になるので、直近 3 時間ぶんを 1 回引いてメモリで突合する。

export type WbgtResolveContext = {
  tokyoSource: WbgtSourceId;
  samples: { wbgtNo: number; prefCd: number; wbgtC: number; measuredAt: Date; source: WbgtSourceId }[];
  spotNameOf: Map<string, string>;
};

const spotKey = (source: WbgtSourceId, wbgtNo: number) => `${source}:${wbgtNo}`;

export async function loadWbgtResolveContext(
  tokyoSource: WbgtSourceId,
  now: Date = new Date(),
): Promise<WbgtResolveContext> {
  const cutoff = new Date(now.getTime() - STALE_AFTER_MS);
  const [samples, spots] = await Promise.all([
    prisma.wbgtSample.findMany({
      where: { measuredAt: { gte: cutoff } },
      select: { wbgtNo: true, prefCd: true, wbgtC: true, measuredAt: true, source: true },
      orderBy: { measuredAt: 'desc' },
    }),
    prisma.wbgtSpot.findMany({ select: { wbgtNo: true, spotName: true, source: true } }),
  ]);
  return {
    tokyoSource,
    samples,
    spotNameOf: new Map(spots.map((s) => [spotKey(s.source, s.wbgtNo), s.spotName])),
  };
}

export function resolveWbgtFromContext(
  ctx: WbgtResolveContext,
  cfg: WbgtConfig,
): ResolvedWbgt | null {
  if (!cfg.prefecture) return null;
  const prefecture = cfg.prefecture;
  const source = sourceForPrefecture(prefecture, ctx.tokyoSource);
  const spotCode = activeSpotCode(cfg, source);

  if (spotCode !== null) {
    const sample = ctx.samples.find((s) => s.source === source && s.wbgtNo === spotCode);
    if (!sample) return null;
    const name = ctx.spotNameOf.get(spotKey(source, spotCode)) ?? `観測点 #${spotCode}`;
    return build(source, prefecture, name, sample.wbgtC, sample.measuredAt);
  }

  const prefCds = new Set(PREFECTURE_TO_PREF_CDS[prefecture]);
  const inPref = ctx.samples.filter((s) => s.source === source && prefCds.has(s.prefCd));
  const picked = maxOfLatestBatch(inPref);
  if (!picked) return null;
  return build(source, prefecture, null, picked.wbgtC, picked.measuredAt);
}
