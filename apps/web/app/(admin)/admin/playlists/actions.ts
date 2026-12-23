'use server';

// 処理本体は lib/admin-ops/playlists-core.ts (管理 API の op と共有)。
// ここでは認証 → FormData/引数の読み取り → core 呼び出し → 画面遷移 だけを行う。

import { setPlaylistItemFitCore } from '@/lib/admin-ops/framing-core';
import { redirect } from 'next/navigation';
import type { Transition } from '@prisma/client';
import { requireAdmin, requireGlobalAdmin } from '@/lib/auth';
import { jstDateToDate, type DaypartValue } from '@/lib/dayparts';
import {
  addPlaylistItemCore,
  assignPlaylistOwnerCore,
  createPlaylistCore,
  deletePlaylistCore,
  movePlaylistItemCore,
  removePlaylistItemCore,
  reorderPlaylistItemsCore,
  updatePlaylistItemCore,
} from '@/lib/admin-ops/playlists-core';

export async function createPlaylist(formData: FormData) {
  const admin = await requireAdmin();
  const { id } = await createPlaylistCore(admin, { name: formData.get('name') });
  redirect(`/admin/playlists/${id}`);
}

// プレイリストの削除はグローバル管理者のみ。
// (ローカル管理者は自分が作ったものに対しても誤操作防止のため不可)
export async function deletePlaylist(playlistId: string) {
  const admin = await requireGlobalAdmin();
  await deletePlaylistCore(admin, playlistId);
  redirect('/admin/playlists');
}

// プレイリストの担当 (createdById) をグローバル管理者が変更する。
export async function assignPlaylistOwner(playlistId: string, formData: FormData) {
  const admin = await requireGlobalAdmin();
  const raw = formData.get('ownerId');
  const ownerId = typeof raw === 'string' && raw.trim() !== '' ? raw : null;
  await assignPlaylistOwnerCore(admin, playlistId, ownerId);
}

export async function addPlaylistItem(playlistId: string, formData: FormData) {
  const user = await requireAdmin();
  const transitionRaw = formData.get('transition');
  await addPlaylistItemCore(user, playlistId, {
    adId: formData.get('adId'),
    durationOverride: formData.get('durationOverride') || undefined,
    transition: typeof transitionRaw === 'string' && transitionRaw ? transitionRaw : undefined,
  });
}

export async function removePlaylistItem(playlistId: string, itemId: string) {
  const user = await requireAdmin();
  await removePlaylistItemCore(user, playlistId, itemId);
}

export async function movePlaylistItem(
  playlistId: string,
  itemId: string,
  direction: 'up' | 'down',
) {
  const user = await requireAdmin();
  await movePlaylistItemCore(user, playlistId, itemId, direction);
}

// DnD で並べ替えた結果を一括反映する。itemIds の順序がそのまま orderIndex 0..N-1 になる。
export async function reorderPlaylistItems(playlistId: string, itemIds: string[]) {
  const user = await requireAdmin();
  await reorderPlaylistItemsCore(user, playlistId, itemIds);
}

// 個別アイテムの transition / durationOverride を更新
export async function updatePlaylistItem(
  playlistId: string,
  itemId: string,
  patch: { transition?: Transition; durationOverride?: number | null },
) {
  const user = await requireAdmin();
  await updatePlaylistItemCore(user, playlistId, itemId, patch);
}

// 流す時間帯 (平日・土日) と掲載期間 (YYYY-MM-DD、日本時間。空欄 = 制限なし)。
// 終了日はその日いっぱい流す。
export async function updatePlaylistItemSchedule(
  playlistId: string,
  itemId: string,
  patch: { daypartWeekday?: DaypartValue; daypartWeekend?: DaypartValue; startYmd?: string; endYmd?: string },
) {
  const user = await requireAdmin();
  const toDate = (v: string | undefined, endOfDay: boolean) =>
    v === undefined ? undefined : v === '' ? null : jstDateToDate(v, endOfDay);
  const startAt = toDate(patch.startYmd, false);
  const endAt = toDate(patch.endYmd, true);
  if (startAt === null && patch.startYmd) throw new Error('日付の形が正しくありません');
  if (endAt === null && patch.endYmd) throw new Error('日付の形が正しくありません');
  await updatePlaylistItemCore(user, playlistId, itemId, {
    daypartWeekday: patch.daypartWeekday,
    daypartWeekend: patch.daypartWeekend,
    startAt,
    endAt,
  });
}

// 行ごとのはめ方 (fit) の上書き。null で素材の設定に戻す。
export async function setPlaylistItemFit(playlistId: string, itemId: string, fit: string | null) {
  const user = await requireAdmin();
  await setPlaylistItemFitCore(user, playlistId, itemId, fit);
}
