// POST: 操作 <name> を実行する。body は op の入力 (JSON)。
import { NextResponse } from 'next/server';
import {
  AdminApiError,
  adminApiErrorResponse,
  assertScope,
  authenticateAdminApi,
} from '@/lib/admin-api-auth';
import { findOp } from '@/lib/admin-ops';

export const dynamic = 'force-dynamic';
// 動画の音量正規化など重めの op もあるので余裕を持たせる
export const maxDuration = 60;

export async function POST(req: Request, { params }: { params: Promise<{ name: string }> }) {
  try {
    const auth = await authenticateAdminApi(req);
    const { name } = await params;
    const op = findOp(name);
    if (!op) throw new AdminApiError(404, `操作 ${name} はありません (GET /api/admin-api/ops で一覧)`);
    assertScope(auth, op.scope);
    const text = await req.text();
    let body: unknown = {};
    if (text.trim()) {
      try {
        body = JSON.parse(text);
      } catch {
        throw new AdminApiError(400, 'body が JSON ではありません');
      }
    }
    const input = op.input.parse(body);
    const result = await op.run(input, auth.user);
    return NextResponse.json(result ?? { ok: true });
  } catch (e) {
    return adminApiErrorResponse(e);
  }
}
