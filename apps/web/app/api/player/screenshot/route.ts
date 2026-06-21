// POST /api/player/screenshot
// Player が定期的に WebView のスクショを JPEG/base64 でアップロードする。
//
// body: { jpegBase64: string, capturedAt?: string (ISO) }
//
// 認証: 通常の Player API key (Bearer)。
// サイズ上限: base64 デコード後 800KB (= 元画像 ~1.07MB) まで。
// それ以上は Player runtime 側で品質を下げる責任。
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { authenticatePlayer } from '@/lib/player-auth';
import { uploadLatestScreenshot } from '@/lib/screenshot-storage';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const BodySchema = z.object({
  // ~1MB base64 = 1.4MB string。次行で長さチェック追加
  jpegBase64: z.string().min(100).max(1.5 * 1024 * 1024),
  capturedAt: z.string().datetime().optional(),
});

const MAX_DECODED_BYTES = 800 * 1024;

export async function POST(request: Request) {
  const player = await authenticatePlayer(request);
  if (!player) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  let body: z.infer<typeof BodySchema>;
  try {
    body = BodySchema.parse(await request.json());
  } catch {
    return NextResponse.json({ error: 'bad body' }, { status: 400 });
  }

  // base64 デコード
  const raw = body.jpegBase64.includes(',')
    ? body.jpegBase64.split(',', 2)[1]!
    : body.jpegBase64;
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(Buffer.from(raw, 'base64'));
  } catch {
    return NextResponse.json({ error: 'bad base64' }, { status: 400 });
  }
  if (bytes.length === 0 || bytes.length > MAX_DECODED_BYTES) {
    return NextResponse.json(
      { error: `decoded size ${bytes.length} out of range` },
      { status: 400 },
    );
  }
  // JPEG マジック (FF D8 FF) の最低限の整合性チェック
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    return NextResponse.json({ error: 'not a JPEG' }, { status: 400 });
  }

  try {
    await uploadLatestScreenshot(player.id, bytes);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'upload failed' },
      { status: 500 },
    );
  }

  const capturedAt = body.capturedAt ? new Date(body.capturedAt) : new Date();
  await prisma.player.update({
    where: { id: player.id },
    data: { lastScreenshotAt: capturedAt },
  });
  return NextResponse.json({ ok: true });
}
