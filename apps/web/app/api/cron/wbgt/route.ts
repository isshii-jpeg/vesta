// POST /api/cron/wbgt
//
// WBGT の実況値を取り込む。30 分ごとに動かす想定。
//
//   環境省 (常時)      … 全国 794 地点の実況推定値
//   東京暑さマップ (任意) … 取得元スイッチが JWA_TOKYO のときだけ 62 区市町村を追加取得
//
// 取得元スイッチが MOE の間は日本気象協会のサーバには 1 リクエストも飛ばさない
// (許諾前提のため。lib/wbgt-jwa.ts の冒頭コメント参照)。
//
// 認証: Authorization: Bearer <CRON_SECRET> 必須。
// 呼び出し方:
//   - Vercel Cron: vercel.json の schedule に登録
//   - 手動: curl -X POST -H "Authorization: Bearer $CRON_SECRET" .../api/cron/wbgt
//
// 環境省 API は無認証だが、過剰アクセスにならないよう 30 分間隔を厳守すること。

import { NextResponse } from 'next/server';
import { ingestMoeSamples, ingestJwaTokyoSamples } from '@/lib/wbgt-ingest';
import { getTokyoWbgtSource } from '@/lib/wbgt-source';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function ingest() {
  const moe = await ingestMoeSamples();

  // 東京だけ別ソースに切り替わっているときは、そちらも取り込む。
  // 片方が落ちても環境省ぶんは残したいので、JWA 側の失敗は握って結果に出すだけにする。
  let jwa: { ok: true; result: Awaited<ReturnType<typeof ingestJwaTokyoSamples>> } | { ok: false; error: string } | null = null;
  if ((await getTokyoWbgtSource()) === 'JWA_TOKYO') {
    try {
      jwa = { ok: true, result: await ingestJwaTokyoSamples() };
    } catch (e) {
      console.error('[cron/wbgt] JWA_TOKYO 取り込み失敗:', e);
      jwa = { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  return { moe, jwa };
}

async function handle(request: Request) {
  const auth = request.headers.get('authorization');
  const expected = process.env.CRON_SECRET;
  if (!expected || auth !== `Bearer ${expected}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const result = await ingest();
  return NextResponse.json({ ok: true, ...result });
}

export async function POST(request: Request) {
  return handle(request);
}

// Vercel Cron は GET で叩く (vercel.json で schedule する場合)。
// /api/cron/budget-check と統一感を出すため Authorization も同じ仕組みで受ける。
export async function GET(request: Request) {
  return handle(request);
}
