'use server';

import { redirect } from 'next/navigation';
import { requireGlobalAdmin } from '@/lib/auth';
import { decideScheduleRequestCore } from '@/lib/admin-ops/schedule-request-core';

export async function decideScheduleRequest(id: string, decision: 'APPROVED' | 'REJECTED', formData: FormData) {
  const user = await requireGlobalAdmin();
  const note = formData.get('decisionNote');
  let q: string;
  try {
    await decideScheduleRequestCore(user, id, decision, typeof note === 'string' ? note : null);
    q = 'ok=' + encodeURIComponent(decision === 'APPROVED' ? '承認して端末に反映しました' : '依頼を差し戻しました');
  } catch (e) {
    q = 'error=' + encodeURIComponent(e instanceof Error ? e.message : String(e));
  }
  redirect(`/admin/schedule-requests?${q}`);
}
