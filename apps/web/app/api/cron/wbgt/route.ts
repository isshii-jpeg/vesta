// POST /api/cron/wbgt
//
// 環境省 熱中症予防情報サイト API から実況推定値 (全国 794 地点) を取得し、
// WbgtSample テーブルに upsert する。30 分ごとに動かす想定。
//
// 認証: Authorization: Bearer <CRON_SECRET> 必須。
// 呼び出し方:
//   - Vercel Cron: vercel.json の schedule に登録
//   - 手動: curl -X POST -H "Authorization: Bearer $CRON_SECRET" .../api/cron/wbgt
//
// 1 リクエストで全 47 都道府県分まとめて取れるので、レート制限とかは気にしない。
// 環境省 API は無認証だが、過剰アクセスにならないよう 30 分間隔を厳守すること。

import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { fetchAllWbgtSamples, parseWbgtDate } from '@/lib/wbgt';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function ingest() {
  const rows = await fetchAllWbgtSamples();
  let skipped = 0;

  // 同じ wbgt_no で複数時刻 (現在時刻と1時間前等) が返るので、
  // **値が入っている** 最新の行だけを残す (未来側の行は wbgt_WO=null で来る)。
  const byWbgtNo = new Map<number, typeof rows[number]>();
  for (const r of rows) {
    if (r.wbgt_WO === null) continue;
    const existing = byWbgtNo.get(r.wbgt_no);
    if (!existing || r.wbgt_date > existing.wbgt_date) {
      byWbgtNo.set(r.wbgt_no, r);
    }
  }

  const data: { wbgtNo: number; measuredAt: Date; prefCd: number; wbgtC: number }[] = [];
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
    });
  }

  // 個別 upsert 794 回 = タイムアウト確実 → 一括 createMany(skipDuplicates) で済ます。
  // 同じ measuredAt の値は変わらないという前提 (環境省の確定値) なので skipDuplicates で
  // 既存行を無視しても問題ない。新しい measuredAt は新行として挿入される。
  const result = await prisma.wbgtSample.createMany({
    data,
    skipDuplicates: true,
  });

  return { written: result.count, skipped, totalRows: rows.length };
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

// Vercel Cron は GET で叩く (vercel.json で schedule する場合)。
// /api/cron/budget-check と統一感を出すため Authorization も同じ仕組みで受ける。
export async function GET(request: Request) {
  const auth = request.headers.get('authorization');
  const expected = process.env.CRON_SECRET;
  if (!expected || auth !== `Bearer ${expected}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const result = await ingest();
  return NextResponse.json({ ok: true, ...result });
}
