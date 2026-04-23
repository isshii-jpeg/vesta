'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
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
});

export async function addPlaylistItem(playlistId: string, formData: FormData) {
  await requireAdmin();
  const parsed = AddItemSchema.safeParse({
    adId: formData.get('adId'),
    durationOverride: formData.get('durationOverride') || undefined,
  });
  if (!parsed.success) throw new Error('広告を選択してください');

  // 末尾に追加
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
  // ターゲットアイテム + 隣接アイテムの orderIndex を入れ替える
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
