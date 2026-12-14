// Player端末からの API リクエスト認証
// Authorization: Bearer <api_key> を SHA-256 で hash 化して Player を引く
import { hashApiKey } from './api-key';
import { prisma } from './prisma';
import type { Player } from '@prisma/client';

export async function authenticatePlayer(
  request: Request,
): Promise<Player | null> {
  const auth = request.headers.get('authorization');
  if (!auth?.startsWith('Bearer ')) return null;
  const token = auth.slice('Bearer '.length).trim();
  if (!token) return null;

  const keyHash = hashApiKey(token);
  const player = await prisma.player.findUnique({ where: { apiKeyHash: keyHash } });
  if (!player && token.startsWith('vsk_')) await recordUnknownKey(request, keyHash);
  return player;
}

// 登録されていないキーで来た端末を記録する (lib/unknown-player-key.ts で管理画面から登録できる)。
// 記録の失敗で 401 の応答を遅らせたり壊したりしないよう、例外は握り潰す。
async function recordUnknownKey(request: Request, keyHash: string): Promise<void> {
  try {
    const h = request.headers;
    const ip = h.get('x-forwarded-for')?.split(',')[0]?.trim() || null;
    const rawCity = h.get('x-vercel-ip-city');
    let city: string | null = null;
    if (rawCity) {
      try {
        city = decodeURIComponent(rawCity);
      } catch {
        city = rawCity;
      }
    }
    const userAgent = h.get('user-agent')?.slice(0, 300) ?? null;
    const now = new Date();
    await prisma.unknownPlayerKey.upsert({
      where: { keyHash },
      create: { keyHash, ip, city, userAgent },
      update: { lastSeenAt: now, hits: { increment: 1 }, ip, city, userAgent },
    });
  } catch (e) {
    console.warn('[player-auth] recordUnknownKey failed', e);
  }
}
