// GET /api/cron/normalize-audio
//
// 未処理 (audioNormalized=false) の VIDEO Ad を 1 件取って ffmpeg loudnorm で
// -16 LUFS に揃え、Supabase Storage に上書きする。
//
// 認証: Authorization: Bearer <CRON_SECRET>
// スケジュール: vercel.json に登録 (5 分ごと推奨)。
// 同時実行: claim 時の updateMany で原子的に取るので二重処理は起きない。

import { NextResponse } from 'next/server';
import { claimAndNormalizeOne } from '@/lib/audio-normalize';

export const dynamic = 'force-dynamic';
// Vercel Pro: 1 タスク 30-60s 想定で 300s まで延ばす
export const maxDuration = 300;

export async function GET(request: Request) {
  const auth = request.headers.get('authorization');
  const expected = process.env.CRON_SECRET;
  if (!expected || auth !== `Bearer ${expected}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const startedAt = Date.now();
  const { adId, result } = await claimAndNormalizeOne();
  const elapsedMs = Date.now() - startedAt;
  if (!adId) {
    return NextResponse.json({ ok: true, processed: 0, elapsedMs });
  }
  return NextResponse.json({
    ok: true,
    processed: 1,
    adId,
    elapsedMs,
    result,
  });
}
