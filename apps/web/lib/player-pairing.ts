// 端末ペアリング: 長い APIキー (vsk_...) を手入力せずに端末へ渡す。
//
// 1. 端末のセットアップ画面が startPairing() → 6 桁の code と pollSecret を受け取り、code を大きく表示
// 2. 管理者が端末ページで code を入力 → claimPairing() が playerId を紐付ける (要グローバル管理者)
// 3. 端末が pollSecret で pollPairing() → 紐付いていれば、その瞬間に APIキーを再発行して平文を返す
//
// 平文の鍵は DB に置かない (再発行と返却を同じリクエストでやる)。code を当てても管理者でなければ
// 紐付けできず、pollSecret を知らなければ鍵は受け取れない。
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { generateApiKey } from './api-key';

export const PAIRING_TTL_MS = 15 * 60_000;
// 認証なしで作れるので、溜まりすぎたら新規を断る (総当たり・荒らし対策)
const MAX_ACTIVE_PAIRINGS = 500;

function hashSecret(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}

export function normalizePairingCode(input: string): string {
  return input.replace(/[^0-9]/g, '');
}

export async function startPairing(): Promise<
  { code: string; pollSecret: string; expiresAt: Date } | { error: 'busy' }
> {
  const now = new Date();
  await prisma.playerPairing.deleteMany({ where: { expiresAt: { lt: now } } });
  const active = await prisma.playerPairing.count();
  if (active >= MAX_ACTIVE_PAIRINGS) return { error: 'busy' };

  const pollSecret = randomBytes(32).toString('hex');
  const expiresAt = new Date(now.getTime() + PAIRING_TTL_MS);
  // 有効な code は一意。衝突したら引き直す
  for (let attempt = 0; attempt < 10; attempt++) {
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    try {
      await prisma.playerPairing.create({
        data: { code, pollSecretHash: hashSecret(pollSecret), expiresAt },
      });
      return { code, pollSecret, expiresAt };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') continue;
      throw e;
    }
  }
  return { error: 'busy' };
}

export type PollResult =
  | { status: 'pending' }
  | { status: 'expired' }
  | { status: 'paired'; apiKey: string; playerName: string };

export async function pollPairing(pollSecret: string): Promise<PollResult> {
  const row = await prisma.playerPairing.findUnique({
    where: { pollSecretHash: hashSecret(pollSecret) },
  });
  if (!row || row.expiresAt < new Date()) return { status: 'expired' };
  if (!row.playerId) return { status: 'pending' };

  const playerId = row.playerId;
  const { plaintext, hash } = generateApiKey();
  // 行の削除と鍵の再発行を 1 トランザクションで。同時 poll で 2 回発行しないよう、
  // 削除できた (= 自分が最初に拾った) ときだけ再発行する。
  const player = await prisma.$transaction(async (tx) => {
    const del = await tx.playerPairing.deleteMany({ where: { id: row.id, playerId } });
    if (del.count !== 1) return null;
    return tx.player.update({
      where: { id: playerId },
      data: { apiKeyHash: hash },
      select: { name: true },
    });
  });
  if (!player) return { status: 'pending' };
  return { status: 'paired', apiKey: plaintext, playerName: player.name };
}

// 管理者が code を入れたとき。成功したら端末の次の poll (数秒以内) で鍵が切り替わる。
export async function claimPairing(
  playerId: string,
  rawCode: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const code = normalizePairingCode(rawCode);
  if (code.length !== 6) return { ok: false, error: '6 桁の数字を入力してください' };
  const res = await prisma.playerPairing.updateMany({
    where: { code, playerId: null, expiresAt: { gt: new Date() } },
    data: { playerId },
  });
  if (res.count !== 1) {
    return {
      ok: false,
      error: 'コードが見つからないか期限切れです。端末の画面に出ている最新のコードを入れてください',
    };
  }
  return { ok: true };
}

// ── 事前発行のセットアップコード (応急用) ─────────────────────────────
//
// 管理者が端末ページで発行 → LINE 等で現地へ → 現地が好きなときにセットアップ画面へ入力。
// 認証なしで入力を試せるので 8 桁 (1 億通り) にし、失敗が続いたら全体で受付を止める。

export const SETUP_CODE_TTL_MS = 24 * 60 * 60_000;
const SETUP_FAILURE_WINDOW_MS = 10 * 60_000;
const SETUP_FAILURE_LIMIT = 30;

export function normalizeSetupCode(input: string): string {
  return input.replace(/[^0-9]/g, '');
}

// 発行するとこの端末の未使用コードは無効になる (最新の 1 つだけ有効)。
// 鍵の再発行は入力された時点なので、それまで端末は今の鍵のまま動き続ける。
export async function issueSetupCode(
  playerId: string,
): Promise<{ code: string; expiresAt: Date }> {
  const expiresAt = new Date(Date.now() + SETUP_CODE_TTL_MS);
  await prisma.playerSetupCode.deleteMany({
    where: { OR: [{ playerId }, { expiresAt: { lt: new Date() } }] },
  });
  for (let attempt = 0; attempt < 10; attempt++) {
    const code = String(randomInt(0, 100_000_000)).padStart(8, '0');
    try {
      await prisma.playerSetupCode.create({
        data: { codeHash: hashSecret(code), playerId, expiresAt },
      });
      return { code, expiresAt };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') continue;
      throw e;
    }
  }
  throw new Error('コードを発行できませんでした。もう一度お試しください');
}

export type RedeemResult =
  | { status: 'ok'; apiKey: string; playerName: string }
  | { status: 'invalid' }
  | { status: 'throttled' };

export async function redeemSetupCode(rawCode: string): Promise<RedeemResult> {
  const since = new Date(Date.now() - SETUP_FAILURE_WINDOW_MS);
  const failures = await prisma.playerSetupFailure.count({ where: { at: { gt: since } } });
  if (failures >= SETUP_FAILURE_LIMIT) return { status: 'throttled' };

  const code = normalizeSetupCode(rawCode);
  const row =
    code.length === 8
      ? await prisma.playerSetupCode.findUnique({ where: { codeHash: hashSecret(code) } })
      : null;
  if (!row || row.expiresAt < new Date()) {
    await prisma.playerSetupFailure.create({ data: {} });
    await prisma.playerSetupFailure.deleteMany({ where: { at: { lt: since } } });
    return { status: 'invalid' };
  }

  const { plaintext, hash } = generateApiKey();
  // 1 回限り: 削除できた (= 最初の入力) ときだけ鍵を再発行する
  const player = await prisma.$transaction(async (tx) => {
    const del = await tx.playerSetupCode.deleteMany({ where: { id: row.id } });
    if (del.count !== 1) return null;
    return tx.player.update({
      where: { id: row.playerId },
      data: { apiKeyHash: hash },
      select: { name: true },
    });
  });
  if (!player) return { status: 'invalid' };
  return { status: 'ok', apiKey: plaintext, playerName: player.name };
}
