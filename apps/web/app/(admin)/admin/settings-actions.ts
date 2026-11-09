'use server';

// グローバル管理者の個人設定 (自分のユーザーレコードに対する操作)。
// 処理本体は lib/admin-ops/system-core.ts (管理 API と共有)。
import { revalidatePath } from 'next/cache';
import { requireGlobalAdmin } from '@/lib/auth';
import { setDailyReportEnabledCore } from '@/lib/admin-ops/system-core';

// 「今日のレポート」メールの受信オン/オフを切り替える。
export async function setDailyReportEnabled(enabled: boolean): Promise<void> {
  const user = await requireGlobalAdmin();
  await setDailyReportEnabledCore(user, enabled);
  revalidatePath('/admin');
}
