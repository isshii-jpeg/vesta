'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireGlobalAdmin } from '@/lib/auth';
import {
  attachAdToRulesetCore,
  createRulesetCore,
  deleteRulesetCore,
  detachAdFromRulesetCore,
  updateDslCore,
} from '@/lib/admin-ops/ads-core';

const NameSchema = z.object({ name: z.string().min(1).max(100) });

export async function createRuleset(formData: FormData) {
  const admin = await requireGlobalAdmin();
  const parsed = NameSchema.safeParse({ name: formData.get('name') });
  if (!parsed.success) throw new Error('ルールセット名を入力してください');

  const ruleset = await createRulesetCore(admin, parsed.data);
  revalidatePath('/admin/rulesets');
  redirect(`/admin/rulesets/${ruleset.id}`);
}

export async function deleteRuleset(rulesetId: string) {
  const admin = await requireGlobalAdmin();
  await deleteRulesetCore(admin, rulesetId);
  revalidatePath('/admin/rulesets');
  redirect('/admin/rulesets');
}

export async function updateDsl(rulesetId: string, formData: FormData) {
  const admin = await requireGlobalAdmin();
  await updateDslCore(admin, rulesetId, String(formData.get('dsl') ?? ''));
  revalidatePath(`/admin/rulesets/${rulesetId}`);
}

const AttachSchema = z.object({
  adId: z.string().min(1),
  priority: z.coerce.number().int().min(0).max(1000).default(0),
});

export async function attachAdToRuleset(rulesetId: string, formData: FormData) {
  const admin = await requireGlobalAdmin();
  const parsed = AttachSchema.safeParse({
    adId: formData.get('adId'),
    priority: formData.get('priority') || 0,
  });
  if (!parsed.success) throw new Error('広告を選択してください');

  await attachAdToRulesetCore(admin, { rulesetId, ...parsed.data });
  revalidatePath(`/admin/rulesets/${rulesetId}`);
}

export async function detachAdFromRuleset(rulesetId: string, adId: string) {
  const admin = await requireGlobalAdmin();
  await detachAdFromRulesetCore(admin, { rulesetId, adId });
  revalidatePath(`/admin/rulesets/${rulesetId}`);
}
