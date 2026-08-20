// POST /api/cron/wbgt-spots
//
// 観測点マスタを WbgtSpot テーブルに取り込む。
//   環境省       … 観測点マスタ CSV (外部取得)
//   東京暑さマップ … lib/wbgt-jwa.ts の静的な 62 区市町村マスタ (外部アクセス無し)
// マスタは年に数回しか更新されないので週1 cron で十分。手動でも叩ける。
//
// URL: https://www.wbgt.env.go.jp/man15NH/wbgt_point_master-{YYYYMMDD}.csv
// 日付は環境省側の最新更新日 (一覧ページに記載)。本実装では既知の固定 URL を使うが、
// 切り替わったら定数を更新する (またはディレクトリ index を叩いて検出するように改修)。

import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { parseSpotMasterCsv, PREFECTURE_TO_PREF_CDS } from '@/lib/wbgt';
import { syncJwaTokyoSpots } from '@/lib/wbgt-ingest';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// 環境省マスタは時々ファイル名が変わる。失敗したら次の候補を試す。
const CANDIDATE_URLS = [
  'https://www.wbgt.env.go.jp/man15NH/wbgt_point_master-20260515.csv',
  'https://www.wbgt.env.go.jp/man15NH/wbgt_point_master-20250515.csv',
  'https://www.wbgt.env.go.jp/man15NH/wbgt_point_master-20240515.csv',
];

async function fetchMaster(): Promise<string> {
  for (const url of CANDIDATE_URLS) {
    const res = await fetch(url, { cache: 'no-store' });
    if (res.ok) return await res.text();
  }
  throw new Error('all candidate master CSV URLs returned non-2xx');
}

async function ingest() {
  const csv = await fetchMaster();
  const spots = parseSpotMasterCsv(csv);

  // 全削除 + createMany で一気に書き直す。
  // マスタは月次更新なので一旦消して入れ直しても運用上問題ない。
  // (個別 upsert を 865 回回すと serverless 関数のタイムアウトに当たる)
  // 削除は source='MOE' に限定する。絞らないと東京暑さマップ側の 62 行まで消える。
  const data = spots.map((s) => ({
    wbgtNo: s.wbgtNo,
    prefectureName: s.prefectureName,
    regionName: s.regionName,
    subregionName: s.subregionName,
    spotName: s.spotName,
    location: s.location,
    latitude: s.latitude,
    longitude: s.longitude,
    prefCds: PREFECTURE_TO_PREF_CDS[s.prefectureName] ?? [],
    source: 'MOE' as const,
  }));

  await prisma.$transaction([
    prisma.wbgtSpot.deleteMany({ where: { source: 'MOE' } }),
    prisma.wbgtSpot.createMany({ data }),
  ]);

  // 東京暑さマップ側は静的マスタなので、取得元スイッチの状態に関わらず常に揃えておく。
  // 先に用意しておけば、切り替えた瞬間に観測点プルダウンが空にならない。
  const jwa = await syncJwaTokyoSpots();

  return { written: data.length, totalRows: spots.length, jwaTokyoWritten: jwa.written };
}

export async function POST(request: Request) {
  const auth = request.headers.get('authorization');
  const expected = process.env.CRON_SECRET;
  if (!expected || auth !== `Bearer ${expected}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const result = await ingest();
  return NextResponse.json({ ok: true, ...result });
}

export async function GET(request: Request) {
  const auth = request.headers.get('authorization');
  const expected = process.env.CRON_SECRET;
  if (!expected || auth !== `Bearer ${expected}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const result = await ingest();
  return NextResponse.json({ ok: true, ...result });
}
