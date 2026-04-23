'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireAdvertiser } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { createAdminClient } from '@/lib/supabase/admin';
import { inferMediaType, ALLOWED_MIME } from '@/lib/ads';

// 2段階アップロード:
//   1. prepareAdUpload: サーバで署名付き Upload URL を発行 (ブラウザ宛てのトークン)
//   2. ブラウザが直接 Supabase Storage に PUT (Vercel 関数を経由しないので
//      ファイルサイズ上限 1MB / 4.5MB に引っかからない)
//   3. finalizeAdUpload: metadata だけサーバに送って Ad レコード作成

const PrepareSchema = z.object({
  fileName: z.string().min(1).max(255),
  mimeType: z.string(),
  sizeBytes: z.number().int().nonnegative().max(200 * 1024 * 1024), // 200MB で防御
});

export async function prepareAdUpload(
  fileName: string,
  mimeType: string,
  sizeBytes: number,
): Promise<{ objectPath: string; token: string }> {
  const user = await requireAdvertiser();
  const parsed = PrepareSchema.safeParse({ fileName, mimeType, sizeBytes });
  if (!parsed.success) throw new Error('ファイル情報が不正です');

  if (!ALLOWED_MIME.includes(mimeType as (typeof ALLOWED_MIME)[number])) {
    throw new Error('対応していないファイル形式です (mp4/webm/png/jpeg/webp のみ)');
  }

  const safeName = fileName.replace(/[^\w.\-]+/g, '_');
  const objectPath = `${user.orgId}/${Date.now()}_${safeName}`;

  const supabase = createAdminClient();
  const { data, error } = await supabase.storage
    .from('ads')
    .createSignedUploadUrl(objectPath);
  if (error || !data) throw new Error(`署名URL発行失敗: ${error?.message ?? 'unknown'}`);

  return { objectPath: data.path, token: data.token };
}

const FinalizeSchema = z.object({
  objectPath: z.string().min(1),
  title: z.string().min(1).max(200),
  durationSec: z.number().int().min(1).max(600),
  mimeType: z.string(),
  campaignId: z.string().nullable().optional(),
});

export async function finalizeAdUpload(input: {
  objectPath: string;
  title: string;
  durationSec: number;
  mimeType: string;
  campaignId?: string | null;
}) {
  const user = await requireAdvertiser();
  const parsed = FinalizeSchema.safeParse(input);
  if (!parsed.success) throw new Error('入稿情報に誤りがあります');

  if (!parsed.data.objectPath.startsWith(`${user.orgId}/`)) {
    throw new Error('不正な object path です');
  }

  // 指定された campaignId が自分の Org のものか検証
  if (parsed.data.campaignId) {
    const cam = await prisma.campaign.findUnique({
      where: { id: parsed.data.campaignId },
      select: { orgId: true },
    });
    if (!cam || cam.orgId !== user.orgId) {
      throw new Error('指定されたキャンペーンが見つかりません');
    }
  }

  await prisma.ad.create({
    data: {
      orgId: user.orgId,
      campaignId: parsed.data.campaignId ?? null,
      title: parsed.data.title,
      mediaUrl: parsed.data.objectPath,
      mediaType: inferMediaType(parsed.data.mimeType),
      durationSec: parsed.data.durationSec,
      status: 'PENDING',
    },
  });

  revalidatePath('/advertiser/ads');
  redirect('/advertiser/ads');
}
