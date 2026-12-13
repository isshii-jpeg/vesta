// POST /api/player/pair
// セットアップ画面 (APIキー未設定の端末) が呼ぶ。認証なし。
// 6 桁の code (画面に表示) と pollSecret (端末だけが持つ) を返す。lib/player-pairing.ts 参照。
import { NextResponse } from 'next/server';
import { startPairing } from '@/lib/player-pairing';

export const dynamic = 'force-dynamic';

export async function POST() {
  const res = await startPairing();
  if ('error' in res) {
    return NextResponse.json({ error: 'busy' }, { status: 429 });
  }
  return NextResponse.json(
    { code: res.code, pollSecret: res.pollSecret, expiresAt: res.expiresAt.toISOString() },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
