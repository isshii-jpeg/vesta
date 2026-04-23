'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

export async function approveAd(adId: string) {
  const admin = await requireAdmin();
  await prisma.ad.update({
    where: { id: adId },
    data: {
      status: 'APPROVED',
      reviewedById: admin.id,
      reviewedAt: new Date(),
      rejectionReason: null,
    },
  });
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

  await prisma.ad.update({
    where: { id: parsed.data.adId },
    data: {
      status: 'REJECTED',
      reviewedById: admin.id,
      reviewedAt: new Date(),
      rejectionReason: parsed.data.reason,
    },
  });
  revalidatePath('/admin/ads');
}
