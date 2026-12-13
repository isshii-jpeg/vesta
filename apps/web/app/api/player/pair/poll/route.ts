// POST /api/player/pair/poll  body: { pollSecret }
// 管理者が code を入れたら { status: 'paired', apiKey } を 1 度だけ返す (この時点で鍵を再発行)。
// 秘密を URL に載せない (アクセスログに残る) よう POST にしている。
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { pollPairing } from '@/lib/player-pairing';

export const dynamic = 'force-dynamic';

const BodySchema = z.object({ pollSecret: z.string().regex(/^[0-9a-f]{64}$/) });

export async function POST(request: Request) {
  const parsed = BodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'bad request' }, { status: 400 });
  }
  const res = await pollPairing(parsed.data.pollSecret);
  return NextResponse.json(res, { headers: { 'Cache-Control': 'no-store' } });
}
