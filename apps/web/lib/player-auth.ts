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

  const player = await prisma.player.findUnique({
    where: { apiKeyHash: hashApiKey(token) },
  });
  return player;
}
