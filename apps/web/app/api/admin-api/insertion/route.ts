// GET: 挿入設定の現状 (頻度ルール / 挿入プール / チェーン一覧)。管理 API (トークン認証)。
import { adminApiHandler } from '@/lib/admin-api-auth';
import { getInsertionState } from '@/lib/insertion-admin';

export const dynamic = 'force-dynamic';

export const GET = adminApiHandler('read', async () => getInsertionState());
