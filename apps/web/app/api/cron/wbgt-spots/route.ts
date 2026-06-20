// POST /api/cron/wbgt-spots
//
// 環境省 観測点マスタ CSV を取り込んで WbgtSpot テーブルに upsert する。
// マスタは年に数回しか更新されないので週1 cron で十分。手動でも叩ける。
//
// URL: https://www.wbgt.env.go.jp/man15NH/wbgt_point_master-{YYYYMMDD}.csv
// 日付は環境省側の最新更新日 (一覧ページに記載)。本実装では既知の固定 URL を使うが、
// 切り替わったら定数を更新する (またはディレクトリ index を叩いて検出するように改修)。

import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { parseSpotMasterCsv, PREFECTURE_TO_PREF_CDS } from '@/lib/wbgt';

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

  let written = 0;
  for (const s of spots) {
    // prefCds: 都道府県の office code をすべて入れる (検索しやすさのため)
    const prefCds = PREFECTURE_TO_PREF_CDS[s.prefectureName] ?? [];
    await prisma.wbgtSpot.upsert({
      where: { wbgtNo: s.wbgtNo },
      create: {
        wbgtNo: s.wbgtNo,
        prefectureName: s.prefectureName,
        regionName: s.regionName,
        subregionName: s.subregionName,
        spotName: s.spotName,
        location: s.location,
        latitude: s.latitude,
        longitude: s.longitude,
        prefCds,
      },
      update: {
        prefectureName: s.prefectureName,
        regionName: s.regionName,
        subregionName: s.subregionName,
        spotName: s.spotName,
        location: s.location,
        latitude: s.latitude,
        longitude: s.longitude,
        prefCds,
      },
    });
    written++;
  }
  return { written, totalRows: spots.length };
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
