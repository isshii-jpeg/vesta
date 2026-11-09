// GET: このトークンで呼べる操作のカタログ (名前・説明・入力の JSON Schema)。MCP のツール一覧の元。
import { NextResponse } from 'next/server';
import { adminApiErrorResponse, authenticateAdminApi } from '@/lib/admin-api-auth';
import { opCatalog } from '@/lib/admin-ops';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const auth = await authenticateAdminApi(req);
    const ops = opCatalog().filter((op) => op.scope === 'read' || auth.scope === 'WRITE');
    return NextResponse.json({ scope: auth.scope, ops });
  } catch (e) {
    return adminApiErrorResponse(e);
  }
}
