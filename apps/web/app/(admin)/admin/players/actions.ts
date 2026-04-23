'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { generateApiKey } from '@/lib/api-key';

const CreateSchema = z.object({
  name: z.string().min(1).max(100),
  location: z.string().max(200).optional(),
  type: z.enum(['ANDROID', 'PC']),
  tier: z.enum(['TIER_A', 'TIER_B', 'TIER_C']),
});

export async function createPlayer(formData: FormData) {
  await requireAdmin();
  const parsed = CreateSchema.safeParse({
    name: formData.get('name'),
    location: formData.get('location') || undefined,
    type: formData.get('type'),
    tier: formData.get('tier'),
  });
  if (!parsed.success) {
    throw new Error('入力内容に誤りがあります');
  }

  const { plaintext, hash } = generateApiKey();
  const player = await prisma.player.create({
    data: {
      name: parsed.data.name,
      location: parsed.data.location,
      type: parsed.data.type,
      tier: parsed.data.tier,
      apiKeyHash: hash,
    },
  });

  revalidatePath('/admin/players');
  redirect(`/admin/players/${player.id}?apiKey=${encodeURIComponent(plaintext)}`);
}

const ModeSchema = z.enum(['PLAYLIST', 'DYNAMIC']);

export async function updatePlayerMode(playerId: string, formData: FormData) {
  await requireAdmin();
  const mode = ModeSchema.parse(formData.get('mode'));
  await prisma.player.update({ where: { id: playerId }, data: { mode } });
  revalidatePath(`/admin/players/${playerId}`);
}

export async function rotateApiKey(playerId: string) {
  await requireAdmin();
  const { plaintext, hash } = generateApiKey();
  await prisma.player.update({ where: { id: playerId }, data: { apiKeyHash: hash } });
  revalidatePath(`/admin/players/${playerId}`);
  redirect(`/admin/players/${playerId}?apiKey=${encodeURIComponent(plaintext)}`);
}

export async function deletePlayer(playerId: string) {
  await requireAdmin();
  await prisma.player.delete({ where: { id: playerId } });
  revalidatePath('/admin/players');
  redirect('/admin/players');
}

const AssignSchema = z.object({
  playlistId: z.string().nullable(),
  rulesetId: z.string().nullable(),
});

export async function updatePlayerAssignment(playerId: string, formData: FormData) {
  await requireAdmin();
  const playlistId = (formData.get('playlistId') as string) || null;
  const rulesetId = (formData.get('rulesetId') as string) || null;
  AssignSchema.parse({ playlistId, rulesetId });

  await prisma.player.update({
    where: { id: playerId },
    data: {
      assignedPlaylistId: playlistId === '' ? null : playlistId,
      assignedRulesetId: rulesetId === '' ? null : rulesetId,
    },
  });
  revalidatePath(`/admin/players/${playerId}`);
}
