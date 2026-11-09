// POST: 対象指定 (ティア / チェーン) を試し当てして、どの端末に出るかを返す。保存はしない。
import { adminApiHandler } from '@/lib/admin-api-auth';
import { previewTargets } from '@/lib/insertion-admin';

export const dynamic = 'force-dynamic';

export const POST = adminApiHandler('read', async (req) => previewTargets(await req.json()));
