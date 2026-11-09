'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth';
import { approveAdCore, rejectAdCore } from '@/lib/admin-ops/ads-core';

export async function approveAd(adId: string) {
  const admin = await requireAdmin();
  await approveAdCore(admin, adId);
  revalidatePath('/admin/ads');
}

const RejectSchema = z.object({
  adId: z.string().min(1),
  reason: z.string().min(1).max(500),
});

export async function rejectAd(formData: FormData) {
  const admin = await requireAdmin();
  const parsed = RejectSchema.safeParse({
    adId: formData.get('adId'),
    reason: formData.get('reason'),
  });
  if (!parsed.success) return;

  await rejectAdCore(admin, parsed.data);
  revalidatePath('/admin/ads');
}
