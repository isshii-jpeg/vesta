'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { Transition } from '@prisma/client';
import { requireAdmin } from '@/lib/auth';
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

export async function deletePlaylist(playlistId: string) {
  await requireAdmin();
  // 端末から参照を切ってから削除
  await prisma.player.updateMany({
    where: { assignedPlaylistId: playlistId },
    data: { assignedPlaylistId: null },
  });
  await prisma.playlist.delete({ where: { id: playlistId } });
  revalidatePath('/admin/playlists');
  redirect('/admin/playlists');
}

const AddItemSchema = z.object({
  adId: z.string().min(1),
  durationOverride: z.coerce.number().int().min(1).max(600).optional(),
  transition: z.nativeEnum(Transition).optional(),
});

export async function addPlaylistItem(playlistId: string, formData: FormData) {
  await requireAdmin();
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

  await prisma.playlistItem.create({
    data: {
      playlistId,
      adId: parsed.data.adId,
      orderIndex: nextIndex,
      durationOverride: parsed.data.durationOverride ?? null,
      transition: parsed.data.transition ?? Transition.NONE,
    },
  });
  revalidatePath(`/admin/playlists/${playlistId}`);
}

export async function removePlaylistItem(playlistId: string, itemId: string) {
  await requireAdmin();
  await prisma.playlistItem.delete({ where: { id: itemId } });
  revalidatePath(`/admin/playlists/${playlistId}`);
}

export async function movePlaylistItem(
  playlistId: string,
  itemId: string,
  direction: 'up' | 'down',
) {
  await requireAdmin();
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
  revalidatePath(`/admin/playlists/${playlistId}`);
}

// DnD で並べ替えた結果を一括反映する。
// itemIds の順序がそのまま orderIndex 0..N-1 になる。
// 衝突を避けるため一旦負値に退避してから本番値を書き込む。
const ReorderSchema = z.object({
  itemIds: z.array(z.string().min(1)).min(1),
});

export async function reorderPlaylistItems(playlistId: string, itemIds: string[]) {
  await requireAdmin();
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
  await requireAdmin();
  const parsed = UpdateItemSchema.safeParse(patch);
  if (!parsed.success) throw new Error('更新内容が不正です');

  const item = await prisma.playlistItem.findUnique({ where: { id: itemId } });
  if (!item || item.playlistId !== playlistId) {
    throw new Error('アイテムが見つかりません');
  }

  await prisma.playlistItem.update({
    where: { id: itemId },
    data: {
      ...(parsed.data.transition !== undefined && { transition: parsed.data.transition }),
      ...(parsed.data.durationOverride !== undefined && {
        durationOverride: parsed.data.durationOverride,
      }),
    },
  });
  revalidatePath(`/admin/playlists/${playlistId}`);
}
