// 管理 API (/api/admin-api/*) のトークン認証。
//
// グローバル管理者がローカルの MCP サーバ (packages/admin-mcp) などから、ブラウザの
// セッション無しで管理操作をするためのもの。トークンは /admin/api-tokens で発行する。
// プレーン値は発行時に 1 度だけ表示し、DB には SHA-256 ハッシュだけを持つ (端末 API キーと同じ)。
//
// 発行できるのも使えるのもグローバル管理者 (ADMIN) だけ。発行後に権限が外れたら、
// そのトークンも即座に使えなくなる (毎回ロールを引き直す)。
// トークンごとに scope を持つ: READ = 閲覧系の操作だけ / WRITE = 閲覧 + 変更。

import { randomBytes } from 'node:crypto';
import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { prisma } from './prisma';
import { hashApiKey } from './api-key';
import type { AuthedUser } from './auth';
import type { AdminApiTokenScope } from '@prisma/client';

const TOKEN_PREFIX = 'mua_';

export function generateAdminApiToken(): { plaintext: string; hash: string } {
  const plaintext = `${TOKEN_PREFIX}${randomBytes(32).toString('hex')}`;
  return { plaintext, hash: hashApiKey(plaintext) };
}

export class AdminApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export type AdminApiAuth = { user: AuthedUser; scope: AdminApiTokenScope };

// 'read' の操作は READ / WRITE どちらのトークンでも可。'write' は WRITE トークンだけ。
export type OpScope = 'read' | 'write';

export function assertScope(auth: AdminApiAuth, required: OpScope): void {
  if (required === 'write' && auth.scope !== 'WRITE') {
    throw new AdminApiError(403, 'このトークンは閲覧専用です (変更には「閲覧 + 変更」のトークンが必要)');
  }
}

export async function authenticateAdminApi(req: Request): Promise<AdminApiAuth> {
  const header = req.headers.get('authorization') ?? '';
  const m = header.match(/^Bearer\s+(\S+)$/i);
  if (!m || !m[1]!.startsWith(TOKEN_PREFIX)) {
    throw new AdminApiError(401, 'Authorization: Bearer mua_... が必要です');
  }
  const row = await prisma.adminApiToken.findUnique({
    where: { tokenHash: hashApiKey(m[1]!) },
    include: { user: { include: { org: true } } },
  });
  if (!row || row.revokedAt) throw new AdminApiError(401, 'トークンが無効です');
  if (row.user.role !== 'ADMIN') {
    throw new AdminApiError(403, 'グローバル管理者のトークンではありません');
  }
  // 最終利用時刻は失敗しても本処理を止めない
  prisma.adminApiToken
    .update({ where: { id: row.id }, data: { lastUsedAt: new Date() } })
    .catch(() => {});
  return {
    scope: row.scope,
    user: {
      id: row.user.id,
      email: row.user.email,
      role: row.user.role,
      orgId: row.user.orgId,
      orgName: row.user.org.name,
      parentAdminId: row.user.parentAdminId,
    },
  };
}

// ルートハンドラの共通ラッパ: 認証 → 権限 → 本処理 → エラーを JSON に変換。
export function adminApiHandler<Ctx>(
  scope: OpScope,
  fn: (req: Request, user: AuthedUser, ctx: Ctx) => Promise<unknown>,
) {
  return async (req: Request, ctx: Ctx) => {
    try {
      const auth = await authenticateAdminApi(req);
      assertScope(auth, scope);
      return NextResponse.json(await fn(req, auth.user, ctx));
    } catch (e) {
      return adminApiErrorResponse(e);
    }
  };
}

export function adminApiErrorResponse(e: unknown): NextResponse {
  if (e instanceof ZodError) {
    const detail = e.issues.map((i) => `${i.path.join('.') || '(body)'}: ${i.message}`).join('; ');
    return NextResponse.json({ error: `入力が不正です: ${detail}` }, { status: 400 });
  }
  if (e instanceof AdminApiError) {
    return NextResponse.json({ error: e.message }, { status: e.status });
  }
  // 画面と共通の処理本体が投げる Error (「権限がありません」「〜が見つかりません」など) は
  // 利用者向けの文言なのでそのまま返す。Prisma などの想定外の例外は中身を伏せる。
  if (e instanceof Error && !e.name.startsWith('PrismaClient')) {
    return NextResponse.json({ error: e.message }, { status: 400 });
  }
  console.error('[admin-api]', e);
  return NextResponse.json({ error: '内部エラー' }, { status: 500 });
}
