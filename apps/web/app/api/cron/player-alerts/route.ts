// GET|POST /api/cron/player-alerts
//
// 営業時間内なのにオフライン / 休止している端末を、グローバル管理者が指定したアドレスへメールで知らせる。
// 判定と送信の本体は lib/player-down-alert.ts。5 分おきに回す想定。
//
// 認証: Authorization: Bearer <CRON_SECRET> 必須。
import { NextResponse } from 'next/server';
import { runPlayerDownAlerts } from '@/lib/player-down-alert';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function handle(request: Request) {
  const auth = request.headers.get('authorization');
  const expected = process.env.CRON_SECRET;
  if (!expected || auth !== `Bearer ${expected}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  // 送信失敗も 200 で返す (cron 側でのリトライ暴走を避ける。未送信分は次の回で送り直す)
  return NextResponse.json({ ok: true, ...(await runPlayerDownAlerts(new Date())) });
}

export const GET = handle;
export const POST = handle;
