// GET /api/cron/analyze-media
//
// 未解析の長尺動画を 1 本取り、ffmpeg で実尺・自然な切れ目 (CM 候補)・ラウドネスを測る
// (lib/media-analysis.ts)。ファイルはダウンロードせず署名 URL をストリームで読む。
//
// 認証: Authorization: Bearer <CRON_SECRET>
// スケジュール: vercel.json (5 分ごと)。同時実行は claim の updateMany で排他。

import { NextResponse } from 'next/server';
import { claimAndAnalyzeOne } from '@/lib/media-analysis';

export const dynamic = 'force-dynamic';
// 60 分動画 (数 GB) をストリームで 1 回読む。関数の上限より少し手前で ffmpeg を打ち切る。
export const maxDuration = 300;
const ANALYSIS_TIMEOUT_MS = 270_000;

export async function GET(request: Request) {
  const auth = request.headers.get('authorization');
  const expected = process.env.CRON_SECRET;
  if (!expected || auth !== `Bearer ${expected}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const startedAt = Date.now();
  const { adId, result } = await claimAndAnalyzeOne(ANALYSIS_TIMEOUT_MS);
  return NextResponse.json({
    ok: true,
    processed: adId ? 1 : 0,
    adId,
    elapsedMs: Date.now() - startedAt,
    result,
  });
}
