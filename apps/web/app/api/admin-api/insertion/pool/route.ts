// POST: 挿入プールに広告を追加 (新規アップロード素材 or 既存素材)。
import { adminApiHandler } from '@/lib/admin-api-auth';
import { createInsertion } from '@/lib/insertion-admin';

export const dynamic = 'force-dynamic';

export const POST = adminApiHandler('write', async (req, user) => createInsertion(await req.json(), user));
