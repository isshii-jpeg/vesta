// プレイリスト操作の処理本体。
//
// 管理画面のサーバアクション (app/(admin)/admin/playlists/actions.ts) と
// 管理 API の op (./playlists.ts) の両方から呼ぶ。
// ここでは require*() / redirect() は呼ばない (認証・画面遷移は呼び出し側の責務)。
// スコープチェック (ensureCanManagePlaylist)・監査ログ・端末への config 再取得の積み込みはここで行う。

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { Transition } from '@prisma/client';
import type { AuthedUser } from '../auth';
import { ensureCanManagePlaylist } from '../admin-scope';
import { auditPlaylistChange } from '../playlist-audit';
import { enqueueConfigRefreshForPlaylist } from '../player-refresh';
import { prisma } from '../prisma';
import { ensureFacilitySeconds, FacilityRestrictedError, restrictedFor } from '../facility-restriction';
import { DAYPARTS } from '../dayparts';

async function assertPlaylistExists(playlistId: string): Promise<void> {
  const p = await prisma.playlist.findUnique({ where: { id: playlistId }, select: { id: true } });
  if (!p) throw new Error('プレイリストが見つかりません');
}

const NameSchema = z.object({ name: z.string().min(1).max(100) });

export async function createPlaylistCore(
  user: AuthedUser,
  input: { name: unknown },
): Promise<{ id: string }> {
  const parsed = NameSchema.safeParse({ name: input.name });
  if (!parsed.success) throw new Error('プレイリスト名を入力してください');
  const playlist = await prisma.playlist.create({
    data: { name: parsed.data.name, createdById: user.id },
  });
  revalidatePath('/admin/playlists');
  return { id: playlist.id };
}

// 呼び出し側でグローバル管理者であることを確認してから呼ぶ。
export async function deletePlaylistCore(_user: AuthedUser, playlistId: string): Promise<void> {
  await assertPlaylistExists(playlistId);
  await prisma.player.updateMany({
    where: { assignedPlaylistId: playlistId },
    data: { assignedPlaylistId: null },
  });
  await prisma.playlist.delete({ where: { id: playlistId } });
  revalidatePath('/admin/playlists');
}

// 呼び出し側でグローバル管理者であることを確認してから呼ぶ。
export async function assignPlaylistOwnerCore(
  _user: AuthedUser,
  playlistId: string,
  ownerId: string | null,
): Promise<void> {
  if (ownerId) {
    const u = await prisma.user.findUnique({
      where: { id: ownerId },
      select: { role: true },
    });
    if (!u || (u.role !== 'ADMIN' && u.role !== 'LOCAL_ADMIN')) {
      throw new Error('指定された管理者ユーザーが見つかりません');
    }
  } else {
    // createdById は NOT NULL なので空割当は受け付けない
    throw new Error('担当者を選択してください');
  }
  await assertPlaylistExists(playlistId);
  await prisma.playlist.update({
    where: { id: playlistId },
    data: { createdById: ownerId },
  });
  // 担当者 (createdById) の変更は配信内容に影響しないので config 再取得は積まない
  revalidatePath(`/admin/playlists/${playlistId}`);
}

const AddItemSchema = z.object({
  adId: z.string().min(1),
  durationOverride: z.coerce.number().int().min(1).max(600).optional(),
  transition: z.nativeEnum(Transition).optional(),
});

export async function addPlaylistItemCore(
  user: AuthedUser,
  playlistId: string,
  input: { adId: unknown; durationOverride?: unknown; transition?: unknown },
): Promise<{ itemId: string }> {
  await ensureCanManagePlaylist(user, playlistId);
  const parsed = AddItemSchema.safeParse(input);
  if (!parsed.success) throw new Error('広告を選択してください');
  await assertPlaylistExists(playlistId);

  const last = await prisma.playlistItem.findFirst({
    where: { playlistId },
    orderBy: { orderIndex: 'desc' },
  });
  const nextIndex = (last?.orderIndex ?? -1) + 1;

  const ad = await prisma.ad.findUnique({
    where: { id: parsed.data.adId },
    select: { title: true, mediaType: true },
  });
  if (!ad) throw new Error('広告が見つかりません');
  // 秒数指定は画像のみ。動画は素材の長さで再生するため durationOverride は付けない。
  const durationOverride = ad.mediaType === 'VIDEO' ? null : parsed.data.durationOverride ?? null;
  // 制限モードの施設: 切り替え効果は MatchUp が決める (なし)。秒数は選択肢から
  const restricted = await restrictedFor(user, playlistId);
  if (restricted && durationOverride != null) ensureFacilitySeconds(durationOverride);

  const item = await prisma.playlistItem.create({
    data: {
      playlistId,
      adId: parsed.data.adId,
      orderIndex: nextIndex,
      durationOverride,
      transition: restricted ? Transition.NONE : (parsed.data.transition ?? Transition.NONE),
    },
  });
  await auditPlaylistChange(user, playlistId, 'add', {
    adId: parsed.data.adId,
    adTitle: ad?.title,
  });
  await enqueueConfigRefreshForPlaylist(playlistId, user);
  revalidatePath(`/admin/playlists/${playlistId}`);
  return { itemId: item.id };
}

export async function removePlaylistItemCore(
  user: AuthedUser,
  playlistId: string,
  itemId: string,
): Promise<void> {
  await ensureCanManagePlaylist(user, playlistId);
  const item = await prisma.playlistItem.findUnique({
    where: { id: itemId },
    select: { adId: true, playlistId: true, ad: { select: { title: true } } },
  });
  // 別プレイリストのアイテムを消せないようにする (スコープチェックは playlistId に対して行っているため)
  if (!item || item.playlistId !== playlistId) throw new Error('アイテムが見つかりません');
  await prisma.playlistItem.delete({ where: { id: itemId } });
  await auditPlaylistChange(user, playlistId, 'remove', {
    adId: item.adId,
    adTitle: item.ad.title,
  });
  await enqueueConfigRefreshForPlaylist(playlistId, user);
  revalidatePath(`/admin/playlists/${playlistId}`);
}

// 1 つ上/下と入れ替える。端にあって動かせない場合は何もしない (moved=false)。
export async function movePlaylistItemCore(
  user: AuthedUser,
  playlistId: string,
  itemId: string,
  direction: 'up' | 'down',
): Promise<{ moved: boolean }> {
  await ensureCanManagePlaylist(user, playlistId);
  const items = await prisma.playlistItem.findMany({
    where: { playlistId },
    orderBy: { orderIndex: 'asc' },
  });
  const idx = items.findIndex((i) => i.id === itemId);
  if (idx < 0) return { moved: false };
  const swapWith = direction === 'up' ? items[idx - 1] : items[idx + 1];
  const target = items[idx];
  if (!swapWith || !target) return { moved: false };

  await prisma.$transaction([
    prisma.playlistItem.update({
      where: { id: target.id },
      data: { orderIndex: swapWith.orderIndex },
    }),
    prisma.playlistItem.update({
      where: { id: swapWith.id },
      data: { orderIndex: target.orderIndex },
    }),
  ]);
  await auditPlaylistChange(user, playlistId, 'reorder');
  await enqueueConfigRefreshForPlaylist(playlistId, user);
  revalidatePath(`/admin/playlists/${playlistId}`);
  return { moved: true };
}

// itemIds の順序がそのまま orderIndex 0..N-1 になる。
// 衝突を避けるため一旦負値に退避してから本番値を書き込む。
const ReorderSchema = z.object({
  itemIds: z.array(z.string().min(1)).min(1),
});

export async function reorderPlaylistItemsCore(
  user: AuthedUser,
  playlistId: string,
  itemIds: unknown,
): Promise<void> {
  await ensureCanManagePlaylist(user, playlistId);
  const parsed = ReorderSchema.safeParse({ itemIds });
  if (!parsed.success) throw new Error('並び順が不正です');

  const existing = await prisma.playlistItem.findMany({
    where: { playlistId },
    select: { id: true },
  });
  const existingSet = new Set(existing.map((e) => e.id));
  if (parsed.data.itemIds.some((id) => !existingSet.has(id))) {
    throw new Error('プレイリストに存在しないアイテムが含まれています');
  }
  if (parsed.data.itemIds.length !== existing.length) {
    throw new Error('プレイリストのアイテム数が一致しません');
  }

  await prisma.$transaction([
    // 1. 負値に退避 (unique 制約は無いが将来追加する場合に備える)
    ...parsed.data.itemIds.map((id, i) =>
      prisma.playlistItem.update({
        where: { id },
        data: { orderIndex: -(i + 1) },
      }),
    ),
    // 2. 本番値を書き込む
    ...parsed.data.itemIds.map((id, i) =>
      prisma.playlistItem.update({
        where: { id },
        data: { orderIndex: i },
      }),
    ),
  ]);

  await auditPlaylistChange(user, playlistId, 'reorder');
  await enqueueConfigRefreshForPlaylist(playlistId, user);
  revalidatePath(`/admin/playlists/${playlistId}`);
}

// 個別アイテムの transition / durationOverride / 流す時間帯 / 掲載期間を更新
const UpdateItemSchema = z.object({
  transition: z.nativeEnum(Transition).optional(),
  durationOverride: z.number().int().min(1).max(600).nullable().optional(),
  daypartWeekday: z.enum(DAYPARTS).optional(),
  daypartWeekend: z.enum(DAYPARTS).optional(),
  // null = 制限なし
  startAt: z.date().nullable().optional(),
  endAt: z.date().nullable().optional(),
});
export type PlaylistItemPatch = z.infer<typeof UpdateItemSchema>;

export async function updatePlaylistItemCore(
  user: AuthedUser,
  playlistId: string,
  itemId: string,
  patch: PlaylistItemPatch,
): Promise<void> {
  await ensureCanManagePlaylist(user, playlistId);
  const parsed = UpdateItemSchema.safeParse(patch);
  if (!parsed.success) throw new Error('更新内容が不正です');
  // 制限モードの施設: 秒数は 5〜30 秒の選択肢から。切り替え効果は MatchUp が決める
  if (await restrictedFor(user, playlistId)) {
    if (parsed.data.transition !== undefined) throw new FacilityRestrictedError();
    if (parsed.data.durationOverride !== undefined) ensureFacilitySeconds(parsed.data.durationOverride);
  }
  const startAt = parsed.data.startAt;
  const endAt = parsed.data.endAt;
  if (startAt && endAt && startAt >= endAt) throw new Error('掲載終了日は開始日より後にしてください');

  const item = await prisma.playlistItem.findUnique({
    where: { id: itemId },
    include: { ad: { select: { title: true, mediaType: true } } },
  });
  if (!item || item.playlistId !== playlistId) {
    throw new Error('アイテムが見つかりません');
  }
  // 動画に秒数を指定しようとしても無視する (再生時間は素材の長さで固定)
  const isVideo = item.ad.mediaType === 'VIDEO';

  await prisma.playlistItem.update({
    where: { id: itemId },
    data: {
      ...(parsed.data.transition !== undefined && { transition: parsed.data.transition }),
      ...(!isVideo && parsed.data.durationOverride !== undefined
        ? { durationOverride: parsed.data.durationOverride }
        : {}),
      ...(parsed.data.daypartWeekday !== undefined && { daypartWeekday: parsed.data.daypartWeekday }),
      ...(parsed.data.daypartWeekend !== undefined && { daypartWeekend: parsed.data.daypartWeekend }),
      ...(startAt !== undefined && { startAt }),
      // 終了日を変えたら、終了前のお知らせを出し直せるようにする
      ...(endAt !== undefined && { endAt, endNoticeSentAt: null }),
    },
  });
  const ad = item.ad;
  await auditPlaylistChange(user, playlistId, 'update', {
    adId: item.adId,
    adTitle: ad?.title,
  });
  await enqueueConfigRefreshForPlaylist(playlistId, user);
  revalidatePath(`/admin/playlists/${playlistId}`);
}
