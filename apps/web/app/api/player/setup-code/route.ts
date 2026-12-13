// POST /api/player/setup-code  body: { code }
// セットアップ画面で、管理者が事前発行した 8 桁コードを入力したとき。認証なし。
// 正しければその端末の APIキーを再発行して返す (lib/player-pairing.ts の redeemSetupCode)。
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { redeemSetupCode } from '@/lib/player-pairing';

export const dynamic = 'force-dynamic';

const BodySchema = z.object({ code: z.string().max(32) });

export async function POST(request: Request) {
  const parsed = BodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'bad request' }, { status: 400 });
  }
  const res = await redeemSetupCode(parsed.data.code);
  const headers = { 'Cache-Control': 'no-store' };
  if (res.status === 'throttled') {
    return NextResponse.json(
      { error: '入力の失敗が続いたため、しばらく受け付けを止めています。10 分ほど待ってからお試しください' },
      { status: 429, headers },
    );
  }
  if (res.status === 'invalid') {
    return NextResponse.json(
      { error: 'コードが違うか、期限切れ・使用済みです' },
      { status: 404, headers },
    );
  }
  return NextResponse.json({ apiKey: res.apiKey, playerName: res.playerName }, { headers });
}
