// PATCH: 頻度ルール (全体スイッチ / 基本頻度 / 時間帯ルール) を部分更新。
import { adminApiHandler } from '@/lib/admin-api-auth';
import { updateRules } from '@/lib/insertion-admin';

export const dynamic = 'force-dynamic';

export const PATCH = adminApiHandler('write', async (req, user) => updateRules(await req.json(), user));
