'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

const NameSchema = z.object({ name: z.string().min(1).max(100) });

export async function createRuleset(formData: FormData) {
  await requireAdmin();
  const parsed = NameSchema.safeParse({ name: formData.get('name') });
  if (!parsed.success) throw new Error('ルールセット名を入力してください');

  const ruleset = await prisma.ruleset.create({
    data: { name: parsed.data.name, dslJson: { type: 'always' } },
  });
  revalidatePath('/admin/rulesets');
  redirect(`/admin/rulesets/${ruleset.id}`);
}

export async function deleteRuleset(rulesetId: string) {
  await requireAdmin();
  await prisma.player.updateMany({
    where: { assignedRulesetId: rulesetId },
    data: { assignedRulesetId: null },
  });
  await prisma.ruleset.delete({ where: { id: rulesetId } });
  revalidatePath('/admin/rulesets');
  redirect('/admin/rulesets');
}

export async function updateDsl(rulesetId: string, formData: FormData) {
  await requireAdmin();
  const raw = String(formData.get('dsl') ?? '');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('DSL は有効な JSON にしてください');
  }
  // ざっくり構造チェック (本格的なバリデーションは @matchup/ruleset-dsl でやる予定)
  if (!parsed || typeof parsed !== 'object' || !('type' in parsed)) {
    throw new Error('DSL の最上位は { "type": "..." } 形式にしてください');
  }
  await prisma.ruleset.update({
    where: { id: rulesetId },
    data: { dslJson: parsed as object },
  });
  revalidatePath(`/admin/rulesets/${rulesetId}`);
}

const AttachSchema = z.object({
  adId: z.string().min(1),
  priority: z.coerce.number().int().min(0).max(1000).default(0),
});

export async function attachAdToRuleset(rulesetId: string, formData: FormData) {
  await requireAdmin();
  const parsed = AttachSchema.safeParse({
    adId: formData.get('adId'),
    priority: formData.get('priority') || 0,
  });
  if (!parsed.success) throw new Error('広告を選択してください');

  await prisma.rulesetAd.create({
    data: { rulesetId, adId: parsed.data.adId, priority: parsed.data.priority },
  });
  revalidatePath(`/admin/rulesets/${rulesetId}`);
}

export async function detachAdFromRuleset(rulesetId: string, adId: string) {
  await requireAdmin();
  await prisma.rulesetAd.delete({
    where: { rulesetId_adId: { rulesetId, adId } },
  });
  revalidatePath(`/admin/rulesets/${rulesetId}`);
}
