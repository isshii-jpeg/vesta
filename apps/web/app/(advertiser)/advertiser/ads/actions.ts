'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireAdvertiser } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { createAdminClient } from '@/lib/supabase/admin';
import { inferMediaType, ALLOWED_MIME } from '@/lib/ads';

const CreateSchema = z.object({
  title: z.string().min(1).max(200),
  durationSec: z.number().int().min(1).max(600),
});

export async function uploadAd(formData: FormData) {
  const user = await requireAdvertiser();

  const file = formData.get('file');
  if (!(file instanceof File) || file.size === 0) {
    throw new Error('ファイルを選択してください');
  }
  if (!ALLOWED_MIME.includes(file.type as (typeof ALLOWED_MIME)[number])) {
    throw new Error('対応していないファイル形式です (mp4/webm/png/jpeg/webp のみ)');
  }

  const parsed = CreateSchema.safeParse({
    title: formData.get('title'),
    durationSec: Number(formData.get('durationSec')),
  });
  if (!parsed.success) {
    throw new Error('タイトルと再生秒数を確認してください');
  }

  // Storage に "<orgId>/<timestamp>_<filename>" で保存
  const supabase = createAdminClient();
  const safeName = file.name.replace(/[^\w.\-]+/g, '_');
  const objectPath = `${user.orgId}/${Date.now()}_${safeName}`;
  const { error: upErr } = await supabase.storage
    .from('ads')
    .upload(objectPath, file, { contentType: file.type, upsert: false });
  if (upErr) {
    throw new Error(`アップロード失敗: ${upErr.message}`);
  }

  // PENDING 状態で登録 → 管理者の審査待ち
  await prisma.ad.create({
    data: {
      orgId: user.orgId,
      title: parsed.data.title,
      mediaUrl: objectPath, // bucket 内パス。表示時に signed URL 生成
      mediaType: inferMediaType(file.type),
      durationSec: parsed.data.durationSec,
      status: 'PENDING',
    },
  });

  revalidatePath('/advertiser/ads');
  redirect('/advertiser/ads');
}
