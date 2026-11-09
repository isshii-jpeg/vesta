'use server';

// 東京都の WBGT 取得元の切替と手動取り込み。
// 処理本体は lib/admin-ops/system-core.ts (管理 API と共有)。

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { requireGlobalAdmin } from '@/lib/auth';
import {
  SystemOpError,
  switchTokyoWbgtSourceCore,
  refetchJwaTokyoNowCore,
} from '@/lib/admin-ops/system-core';

const PAGE = '/admin/system/wbgt-source';

function back(qs: Record<string, string>): never {
  redirect(`${PAGE}?${new URLSearchParams(qs).toString()}`);
}

// redirect() は例外で制御を返すので、core の呼び出し (try) の外で呼ぶ。
async function runCore<T>(fn: () => Promise<T>): Promise<T> {
  let result: T;
  try {
    result = await fn();
  } catch (e) {
    if (e instanceof SystemOpError) back({ error: e.message });
    throw e;
  }
  return result;
}

export async function switchTokyoWbgtSource(formData: FormData) {
  const user = await requireGlobalAdmin();
  const r = await runCore(() => switchTokyoWbgtSourceCore(user, formData.get('source')));
  if (!r.changed) back({ info: r.message });

  revalidatePath(PAGE);
  revalidatePath('/admin/wbgt');
  back({ info: r.message });
}

// 東京暑さマップから今すぐ取り込む (cron を待たずに動作確認したいとき用)。
export async function refetchJwaTokyoNow() {
  await requireGlobalAdmin();
  const r = await runCore(() => refetchJwaTokyoNowCore());

  revalidatePath(PAGE);
  back({ info: r.message });
}
