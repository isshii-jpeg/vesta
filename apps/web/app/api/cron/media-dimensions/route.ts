// GET /api/cron/media-dimensions
//
// 幅・高さの分からない素材 (既存素材・広告主入稿など) を ffmpeg で測って埋める (lib/media-dimensions.ts)。
// 1 回あたり最大 30 本。ヘッダだけ読むので 1 本数秒。
//
// 認証: Authorization: Bearer <CRON_SECRET>
// スケジュール: vercel.json (5 分ごと)

import { NextResponse } from 'next/server';
import { backfillDimensions } from '@/lib/media-dimensions';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export async function GET(request: Request) {
  const auth = request.headers.get('authorization');
  const expected = process.env.CRON_SECRET;
  if (!expected || auth !== `Bearer ${expected}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const startedAt = Date.now();
  const result = await backfillDimensions({ limit: 30, deadlineMs: startedAt + 110_000 });
  return NextResponse.json({ ok: true, ...result, elapsedMs: Date.now() - startedAt });
}
