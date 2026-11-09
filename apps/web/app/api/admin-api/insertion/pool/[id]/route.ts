// PATCH: 挿入広告の重み / 有効 / ティア / 期間 / チェーン指定を変更。DELETE: プールから外す。
import { adminApiHandler } from '@/lib/admin-api-auth';
import { removeInsertion, updateInsertion } from '@/lib/insertion-admin';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = adminApiHandler<Ctx>('write', async (req, user, { params }) =>
  updateInsertion((await params).id, await req.json(), user),
);

export const DELETE = adminApiHandler<Ctx>('write', async (_req, user, { params }) =>
  removeInsertion((await params).id, user),
);
