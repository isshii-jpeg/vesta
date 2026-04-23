'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireAdvertiser } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { ScheduleSchema } from '@/lib/schedule';

const CreateSchema = z.object({
  name: z.string().min(1).max(200),
  startDate: z.string().min(1),
  endDate: z.string().min(1),
  dailyBudgetJpy: z.coerce.number().int().nonnegative().optional(),
  totalBudgetJpy: z.coerce.number().int().nonnegative().optional(),
});

export async function createCampaign(formData: FormData) {
  const user = await requireAdvertiser();
  const parsed = CreateSchema.safeParse({
    name: formData.get('name'),
    startDate: formData.get('startDate'),
    endDate: formData.get('endDate'),
    dailyBudgetJpy: formData.get('dailyBudgetJpy') || undefined,
    totalBudgetJpy: formData.get('totalBudgetJpy') || undefined,
  });
  if (!parsed.success) throw new Error('入力内容を確認してください');

  const startDate = new Date(parsed.data.startDate);
  const endDate = new Date(parsed.data.endDate);
  if (endDate < startDate) throw new Error('終了日は開始日以降にしてください');

  const campaign = await prisma.campaign.create({
    data: {
      orgId: user.orgId,
      name: parsed.data.name,
      startDate,
      endDate,
      dailyBudgetJpy: parsed.data.dailyBudgetJpy ?? null,
      totalBudgetJpy: parsed.data.totalBudgetJpy ?? null,
      status: 'DRAFT',
    },
  });
  revalidatePath('/advertiser/campaigns');
  redirect(`/advertiser/campaigns/${campaign.id}`);
}

const UpdateSchema = CreateSchema.extend({
  scheduleJson: z.string(),
});

export async function updateCampaign(campaignId: string, formData: FormData) {
  const user = await requireAdvertiser();
  const own = await prisma.campaign.findUnique({ where: { id: campaignId } });
  if (!own || own.orgId !== user.orgId) throw new Error('権限がありません');

  const parsed = UpdateSchema.safeParse({
    name: formData.get('name'),
    startDate: formData.get('startDate'),
    endDate: formData.get('endDate'),
    dailyBudgetJpy: formData.get('dailyBudgetJpy') || undefined,
    totalBudgetJpy: formData.get('totalBudgetJpy') || undefined,
    scheduleJson: formData.get('scheduleJson') || '{}',
  });
  if (!parsed.success) throw new Error('入力内容を確認してください');

  // schedule の妥当性検証
  let scheduleObj: object;
  try {
    scheduleObj = JSON.parse(parsed.data.scheduleJson);
  } catch {
    throw new Error('スケジュール JSON が壊れています');
  }
  const schedRes = ScheduleSchema.safeParse(scheduleObj);
  if (!schedRes.success) throw new Error('スケジュール形式が不正です');

  await prisma.campaign.update({
    where: { id: campaignId },
    data: {
      name: parsed.data.name,
      startDate: new Date(parsed.data.startDate),
      endDate: new Date(parsed.data.endDate),
      dailyBudgetJpy: parsed.data.dailyBudgetJpy ?? null,
      totalBudgetJpy: parsed.data.totalBudgetJpy ?? null,
      scheduleJson: scheduleObj,
    },
  });
  revalidatePath(`/advertiser/campaigns/${campaignId}`);
}

export async function setCampaignStatus(
  campaignId: string,
  next: 'ACTIVE' | 'PAUSED' | 'ENDED' | 'DRAFT',
) {
  const user = await requireAdvertiser();
  const own = await prisma.campaign.findUnique({ where: { id: campaignId } });
  if (!own || own.orgId !== user.orgId) throw new Error('権限がありません');

  await prisma.campaign.update({
    where: { id: campaignId },
    data: {
      status: next,
      pausedReason: next === 'PAUSED' ? 'MANUAL' : null,
    },
  });
  revalidatePath(`/advertiser/campaigns/${campaignId}`);
  revalidatePath('/advertiser/campaigns');
}

export async function deleteCampaign(campaignId: string) {
  const user = await requireAdvertiser();
  const own = await prisma.campaign.findUnique({ where: { id: campaignId } });
  if (!own || own.orgId !== user.orgId) throw new Error('権限がありません');

  // 紐付いた広告は campaignId が SetNull されて独立広告に戻る (schema onDelete: SetNull)
  await prisma.campaign.delete({ where: { id: campaignId } });
  revalidatePath('/advertiser/campaigns');
  redirect('/advertiser/campaigns');
}
