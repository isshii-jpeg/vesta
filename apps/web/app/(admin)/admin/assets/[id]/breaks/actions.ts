'use server';

import { redirect } from 'next/navigation';
import { requireGlobalAdmin } from '@/lib/auth';
import { reanalyzeCore, setAdBreaksCore } from '@/lib/admin-ops/media-core';
import { parseDuration } from '@/lib/media-limits';

function back(adId: string, msg: { info?: string; error?: string }): never {
  const q = new URLSearchParams(msg as Record<string, string>).toString();
  redirect(`/admin/assets/${adId}/breaks?${q}`);
}

// "12:30, 25:00 / 41:05" のように並べた位置を秒にして手動指定にする
export async function saveManualBreaks(adId: string, formData: FormData) {
  const user = await requireGlobalAdmin();
  const text = String(formData.get('breaks') ?? '');
  const parts = text
    .split(/[\s,、/]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const secs: number[] = [];
  for (const p of parts) {
    const v = parseDuration(p);
    if (v === null) back(adId, { error: `「${p}」を時刻として読めません (例: 12:30 / 1:02:03)` });
    secs.push(v);
  }
  try {
    await setAdBreaksCore(user, { adId, breaksSec: secs });
  } catch (e) {
    back(adId, { error: e instanceof Error ? e.message : String(e) });
  }
  back(adId, { info: secs.length > 0 ? `CM 位置を ${secs.length} か所に設定しました` : 'この動画には途中の広告を入れません' });
}

export async function resetBreaksToAuto(adId: string) {
  const user = await requireGlobalAdmin();
  try {
    await setAdBreaksCore(user, { adId, breaksSec: null });
  } catch (e) {
    back(adId, { error: e instanceof Error ? e.message : String(e) });
  }
  back(adId, { info: '自動 (解析した自然な切れ目) に戻しました' });
}

export async function reanalyze(adId: string) {
  const user = await requireGlobalAdmin();
  let message: string;
  try {
    message = (await reanalyzeCore(user, adId)).message;
  } catch (e) {
    back(adId, { error: e instanceof Error ? e.message : String(e) });
  }
  back(adId, { info: message });
}
