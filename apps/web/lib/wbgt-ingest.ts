// WBGT の取り込み処理。cron (/api/cron/wbgt, /api/cron/wbgt-spots) と
// 管理画面の「今すぐ取得」ボタンから共通で呼ぶ。

import { prisma } from './prisma';
import { fetchAllWbgtSamples, parseWbgtDate } from './wbgt';
import {
  JWA_TOKYO_MUNICIPALITIES,
  TOKYO_PREF_CD,
  fetchJwaTokyoHourly,
  jwaMunicipality,
} from './wbgt-jwa';

export type IngestResult = {
  written: number;
  skipped: number;
  totalRows: number;
  /** 参考情報 (取得元の版など) */
  note?: string;
};

// ── 環境省: 実況推定値 ──────────────────────────────────────

export async function ingestMoeSamples(): Promise<IngestResult> {
  const rows = await fetchAllWbgtSamples();
  let skipped = 0;

  // 同じ wbgt_no で複数時刻 (現在時刻と1時間前等) が返るので、
  // **値が入っている** 最新の行だけを残す (未来側の行は wbgt_WO=null で来る)。
  const byWbgtNo = new Map<number, (typeof rows)[number]>();
  for (const r of rows) {
    if (r.wbgt_WO === null) continue;
    const existing = byWbgtNo.get(r.wbgt_no);
    if (!existing || r.wbgt_date > existing.wbgt_date) {
      byWbgtNo.set(r.wbgt_no, r);
    }
  }

  const data: { wbgtNo: number; measuredAt: Date; prefCd: number; wbgtC: number; source: 'MOE' }[] = [];
  for (const r of byWbgtNo.values()) {
    if (r.wbgt_WO === null) {
      skipped++;
      continue; // 未来の時間帯は null になる
    }
    const wbgtC = parseFloat(r.wbgt_WO);
    if (!Number.isFinite(wbgtC)) {
      skipped++;
      continue;
    }
    data.push({
      wbgtNo: r.wbgt_no,
      measuredAt: parseWbgtDate(r.wbgt_date),
      prefCd: r.pref_cd,
      wbgtC,
      source: 'MOE',
    });
  }

  // 個別 upsert 794 回 = タイムアウト確実 → 一括 createMany(skipDuplicates) で済ます。
  // 同じ measuredAt の値は変わらないという前提 (環境省の確定値) なので skipDuplicates で
  // 既存行を無視しても問題ない。新しい measuredAt は新行として挿入される。
  const result = await prisma.wbgtSample.createMany({ data, skipDuplicates: true });
  return { written: result.count, skipped, totalRows: rows.length };
}

// ── 日本気象協会: 東京暑さマップ ────────────────────────────
//
// ⚠ 許諾前提。呼び出し側で取得元スイッチが JWA_TOKYO になっていることを確認すること。
//   スイッチが MOE の間は 1 リクエストも飛ばさない。

export async function ingestJwaTokyoSamples(): Promise<IngestResult> {
  const { timestamp, samples, unknownCodes } = await fetchJwaTokyoHourly();

  const data = samples.map((s) => ({
    wbgtNo: s.code,
    measuredAt: s.measuredAt,
    prefCd: TOKYO_PREF_CD,
    wbgtC: s.wbgtC,
    source: 'JWA_TOKYO' as const,
  }));

  const result = await prisma.wbgtSample.createMany({ data, skipDuplicates: true });
  if (unknownCodes.length > 0) {
    // 市区町村再編などでマスタとズレたら気付けるようにログに残す。
    console.warn('[wbgt] JWA_TOKYO: マスタに無い地点コード', unknownCodes);
  }
  return {
    written: result.count,
    skipped: unknownCodes.length,
    totalRows: samples.length + unknownCodes.length,
    note: `prodRefTime=${timestamp}`,
  };
}

// ── 観測点マスタ ────────────────────────────────────────────

// 東京暑さマップの 62 区市町村を WbgtSpot に流し込む。
// マスタはコード内の静的定義なので外部アクセスは発生しない。
export async function syncJwaTokyoSpots(): Promise<{ written: number }> {
  const data = JWA_TOKYO_MUNICIPALITIES.map((m) => ({
    wbgtNo: m.code,
    prefectureName: '東京都',
    regionName: '関東',
    subregionName: m.subregion,
    spotName: m.name,
    location: m.cityHall,
    latitude: m.lat,
    longitude: m.lng,
    prefCds: [TOKYO_PREF_CD],
    source: 'JWA_TOKYO' as const,
  }));

  // MOE 側の行を巻き込まないよう source で絞って入れ替える。
  await prisma.$transaction([
    prisma.wbgtSpot.deleteMany({ where: { source: 'JWA_TOKYO' } }),
    prisma.wbgtSpot.createMany({ data }),
  ]);
  return { written: data.length };
}

// 取り込み済みの東京暑さマップデータの状況 (管理画面の表示用)。
export async function jwaTokyoIngestStatus(): Promise<{
  spotCount: number;
  latestMeasuredAt: Date | null;
  latestSampleCount: number;
  hottest: { name: string; wbgtC: number } | null;
}> {
  const [spotCount, latest] = await Promise.all([
    prisma.wbgtSpot.count({ where: { source: 'JWA_TOKYO' } }),
    prisma.wbgtSample.findFirst({
      where: { source: 'JWA_TOKYO' },
      orderBy: { measuredAt: 'desc' },
      select: { measuredAt: true },
    }),
  ]);
  if (!latest) {
    return { spotCount, latestMeasuredAt: null, latestSampleCount: 0, hottest: null };
  }
  const batch = await prisma.wbgtSample.findMany({
    where: { source: 'JWA_TOKYO', measuredAt: latest.measuredAt },
    select: { wbgtNo: true, wbgtC: true },
  });
  const top = batch.reduce<{ wbgtNo: number; wbgtC: number } | null>(
    (acc, s) => (acc === null || s.wbgtC > acc.wbgtC ? s : acc),
    null,
  );
  return {
    spotCount,
    latestMeasuredAt: latest.measuredAt,
    latestSampleCount: batch.length,
    hottest: top
      ? { name: jwaMunicipality(top.wbgtNo)?.name ?? `#${top.wbgtNo}`, wbgtC: top.wbgtC }
      : null,
  };
}
