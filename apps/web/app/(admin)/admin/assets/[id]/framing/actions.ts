'use server';

import { requireAdmin } from '@/lib/auth';
import { saveAdFramingCore } from '@/lib/admin-ops/framing-core';

export async function saveAdFraming(
  adId: string,
  input: { framing: unknown; targetOrientation: string },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await requireAdmin();
  try {
    await saveAdFramingCore(user, adId, input);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
