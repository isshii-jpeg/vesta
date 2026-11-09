// POST: 素材アップロード用の署名 URL を発行する。クライアントは signedUrl に PUT した後、
// objectPath を /pool に渡して挿入広告として登録する。
import { adminApiHandler } from '@/lib/admin-api-auth';
import { prepareInsertionUpload } from '@/lib/insertion-admin';

export const dynamic = 'force-dynamic';

export const POST = adminApiHandler('write', async (req) => prepareInsertionUpload(await req.json()));
