'use server';

import { redirect } from 'next/navigation';
import { requireGlobalAdmin } from '@/lib/auth';
import { revertSettingChangeCore } from '@/lib/admin-ops/revert-core';

export async function revertSettingChange(auditId: string) {
  const user = await requireGlobalAdmin();
  let q: string;
  try {
    await revertSettingChangeCore(user, auditId);
    q = 'ok=' + encodeURIComponent('変更前の設定に戻しました。1 分ほどで端末に届きます');
  } catch (e) {
    q = 'error=' + encodeURIComponent(e instanceof Error ? e.message : String(e));
  }
  redirect(`/admin/history?${q}`);
}
