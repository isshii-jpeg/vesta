'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { Transition } from '@prisma/client';
import { requireAdmin, requireGlobalAdmin } from '@/lib/auth';
import { ensureCanManagePlaylist } from '@/lib/admin-scope';
import { auditPlaylistChange } from '@/lib/playlist-audit';
import { enqueueConfigRefreshForPlaylist } from '@/lib/player-refresh';
import { prisma } from '@/lib/prisma';

const NameSchema = z.object({ name: z.string().min(1).max(100) });

export async function createPlaylist(formData: FormData) {
  const admin = await requireAdmin();
  const parsed = NameSchema.safeParse({ name: formData.get('name') });
  if (!parsed.success) throw new Error('プレイリスト名を入力してください');

  const playlist = await prisma.playlist.create({
    data: { name: parsed.data.name, createdById: admin.id },
  });
  revalidatePath('/admin/playlists');
  redirect(`/admin/playlists/${playlist.id}`);
}

// プレイリストの削除はグローバル管理者のみ。
// (ローカル管理者は自分が作ったものに対しても誤操作防止のため不可)
export async function deletePlaylist(playlistId: string) {
  await requireGlobalAdmin();
  await prisma.player.updateMany({
    where: { assignedPlaylistId: playlistId },
    data: { assignedPlaylistId: null },
  });
  await prisma.playlist.delete({ where: { id: playlistId } });
  revalidatePath('/admin/playlists');
  redirect('/admin/playlists');
}

// プレイリストの担当 (createdById) をグローバル管理者が変更する。
export async function assignPlaylistOwner(playlistId: string, formData: FormData) {
  await requireGlobalAdmin();
  const raw = formData.get('ownerId');
  const ownerId = typeof raw === 'string' && raw.trim() !== '' ? raw : null;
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

export async function addPlaylistItem(playlistId: string, formData: FormData) {
  const user = await requireAdmin();
  await ensureCanManagePlaylist(user, playlistId);
  const transitionRaw = formData.get('transition');
  const parsed = AddItemSchema.safeParse({
    adId: formData.get('adId'),
    durationOverride: formData.get('durationOverride') || undefined,
    transition: typeof transitionRaw === 'string' && transitionRaw ? transitionRaw : undefined,
  });
  if (!parsed.success) throw new Error('広告を選択してください');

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

  await prisma.playlistItem.create({
    data: {
      playlistId,
      adId: parsed.data.adId,
      orderIndex: nextIndex,
      durationOverride,
      transition: parsed.data.transition ?? Transition.NONE,
    },
  });
  await auditPlaylistChange(user, playlistId, 'add', {
    adId: parsed.data.adId,
    adTitle: ad?.title,
  });
  await enqueueConfigRefreshForPlaylist(playlistId, user);
  revalidatePath(`/admin/playlists/${playlistId}`);
}

export async function removePlaylistItem(playlistId: string, itemId: string) {
  const user = await requireAdmin();
  await ensureCanManagePlaylist(user, playlistId);
  const item = await prisma.playlistItem.findUnique({
    where: { id: itemId },
    select: { adId: true, ad: { select: { title: true } } },
  });
  await prisma.playlistItem.delete({ where: { id: itemId } });
  await auditPlaylistChange(user, playlistId, 'remove', {
    adId: item?.adId,
    adTitle: item?.ad.title,
  });
  await enqueueConfigRefreshForPlaylist(playlistId, user);
  revalidatePath(`/admin/playlists/${playlistId}`);
}

export async function movePlaylistItem(
  playlistId: string,
  itemId: string,
  direction: 'up' | 'down',
) {
  const user = await requireAdmin();
  await ensureCanManagePlaylist(user, playlistId);
  const items = await prisma.playlistItem.findMany({
    where: { playlistId },
    orderBy: { orderIndex: 'asc' },
  });
  const idx = items.findIndex((i) => i.id === itemId);
  if (idx < 0) return;
  const swapWith = direction === 'up' ? items[idx - 1] : items[idx + 1];
  const target = items[idx];
  if (!swapWith || !target) return;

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
}

// DnD で並べ替えた結果を一括反映する。
// itemIds の順序がそのまま orderIndex 0..N-1 になる。
// 衝突を避けるため一旦負値に退避してから本番値を書き込む。
const ReorderSchema = z.object({
  itemIds: z.array(z.string().min(1)).min(1),
});

export async function reorderPlaylistItems(playlistId: string, itemIds: string[]) {
  const user = await requireAdmin();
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

// 個別アイテムの transition / durationOverride を更新
const UpdateItemSchema = z.object({
  transition: z.nativeEnum(Transition).optional(),
  durationOverride: z.number().int().min(1).max(600).nullable().optional(),
});

export async function updatePlaylistItem(
  playlistId: string,
  itemId: string,
  patch: { transition?: Transition; durationOverride?: number | null },
) {
  const user = await requireAdmin();
  await ensureCanManagePlaylist(user, playlistId);
  const parsed = UpdateItemSchema.safeParse(patch);
  if (!parsed.success) throw new Error('更新内容が不正です');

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
