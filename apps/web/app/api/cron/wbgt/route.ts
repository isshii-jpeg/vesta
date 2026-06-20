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
  let written = 0;
  let skipped = 0;

  // 同じ wbgt_no で複数時刻 (現在時刻と1時間前等) が返るので、最新だけ残す。
  const byWbgtNo = new Map<number, typeof rows[number]>();
  for (const r of rows) {
    const existing = byWbgtNo.get(r.wbgt_no);
    if (!existing || r.wbgt_date > existing.wbgt_date) {
      byWbgtNo.set(r.wbgt_no, r);
    }
  }

  for (const r of byWbgtNo.values()) {
    const wbgtC = parseFloat(r.wbgt_WO);
    if (!Number.isFinite(wbgtC)) {
      skipped++;
      continue;
    }
    const measuredAt = parseWbgtDate(r.wbgt_date);
    await prisma.wbgtSample.upsert({
      where: { wbgtNo_measuredAt: { wbgtNo: r.wbgt_no, measuredAt } },
      create: { wbgtNo: r.wbgt_no, measuredAt, prefCd: r.pref_cd, wbgtC },
      update: { wbgtC, prefCd: r.pref_cd },
    });
    written++;
  }

  return { written, skipped, totalRows: rows.length };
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
