'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { createAdminClient } from '@/lib/supabase/admin';
import { inferMediaType, ALLOWED_MIME } from '@/lib/ads';

// 管理者直接アップロード:
// MatchUp Operations org の Ad として保存し、自動 APPROVED にする。
// 広告主入稿フロー (advertiser/ads/new) と同じ2段階アップロードを admin 経路で再実装。

async function getOpsOrgId(): Promise<string> {
  const ops = await prisma.organization.findFirst({ where: { type: 'ADMIN' } });
  if (!ops) throw new Error('MatchUp Operations 組織が見つかりません (seed 未実行?)');
  return ops.id;
}

const PrepareSchema = z.object({
  fileName: z.string().min(1).max(255),
  mimeType: z.string(),
  sizeBytes: z.number().int().nonnegative().max(200 * 1024 * 1024),
});

export async function prepareAssetUpload(
  fileName: string,
  mimeType: string,
  sizeBytes: number,
): Promise<{ objectPath: string; token: string }> {
  await requireAdmin();
  const parsed = PrepareSchema.safeParse({ fileName, mimeType, sizeBytes });
  if (!parsed.success) throw new Error('ファイル情報が不正です');
  if (!ALLOWED_MIME.includes(mimeType as (typeof ALLOWED_MIME)[number])) {
    throw new Error('対応していないファイル形式です (mp4/webm/png/jpeg/webp のみ)');
  }

  const opsOrgId = await getOpsOrgId();
  const safeName = fileName.replace(/[^\w.\-]+/g, '_');
  const objectPath = `${opsOrgId}/${Date.now()}_${safeName}`;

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
  addToPlaylistId: z.string().optional().nullable(),
});

export async function finalizeAssetUpload(input: {
  objectPath: string;
  title: string;
  durationSec: number;
  mimeType: string;
  addToPlaylistId?: string | null;
}): Promise<{ adId: string }> {
  const admin = await requireAdmin();
  const parsed = FinalizeSchema.safeParse(input);
  if (!parsed.success) throw new Error('入稿情報に誤りがあります');

  const opsOrgId = await getOpsOrgId();
  if (!parsed.data.objectPath.startsWith(`${opsOrgId}/`)) {
    throw new Error('不正な object path です');
  }

  const ad = await prisma.ad.create({
    data: {
      orgId: opsOrgId,
      title: parsed.data.title,
      mediaUrl: parsed.data.objectPath,
      mediaType: inferMediaType(parsed.data.mimeType),
      durationSec: parsed.data.durationSec,
      status: 'APPROVED',
      reviewedById: admin.id,
      reviewedAt: new Date(),
    },
  });

  if (parsed.data.addToPlaylistId) {
    const last = await prisma.playlistItem.findFirst({
      where: { playlistId: parsed.data.addToPlaylistId },
      orderBy: { orderIndex: 'desc' },
    });
    await prisma.playlistItem.create({
      data: {
        playlistId: parsed.data.addToPlaylistId,
        adId: ad.id,
        orderIndex: (last?.orderIndex ?? -1) + 1,
      },
    });
    revalidatePath(`/admin/playlists/${parsed.data.addToPlaylistId}`);
  }

  revalidatePath('/admin/assets');
  return { adId: ad.id };
}

const AddToPlaylistSchema = z.object({
  adId: z.string().min(1),
  playlistId: z.string().min(1),
});

export async function addAssetToPlaylist(formData: FormData) {
  await requireAdmin();
  const parsed = AddToPlaylistSchema.safeParse({
    adId: formData.get('adId'),
    playlistId: formData.get('playlistId'),
  });
  if (!parsed.success) throw new Error('プレイリストを選択してください');

  const last = await prisma.playlistItem.findFirst({
    where: { playlistId: parsed.data.playlistId },
    orderBy: { orderIndex: 'desc' },
  });
  await prisma.playlistItem.create({
    data: {
      playlistId: parsed.data.playlistId,
      adId: parsed.data.adId,
      orderIndex: (last?.orderIndex ?? -1) + 1,
    },
  });
  revalidatePath(`/admin/playlists/${parsed.data.playlistId}`);
  revalidatePath('/admin/assets');
  redirect(`/admin/playlists/${parsed.data.playlistId}`);
}

export async function deleteAsset(adId: string) {
  await requireAdmin();
  const opsOrgId = await getOpsOrgId();
  const ad = await prisma.ad.findUnique({ where: { id: adId } });
  if (!ad || ad.orgId !== opsOrgId) {
    throw new Error('管理者アップロードのアセットのみ削除できます');
  }
  // 参照されている playlist から外す
  await prisma.playlistItem.deleteMany({ where: { adId } });
  // Supabase Storage からも削除
  const supabase = createAdminClient();
  await supabase.storage.from('ads').remove([ad.mediaUrl]);
  await prisma.ad.delete({ where: { id: adId } });
  revalidatePath('/admin/assets');
}
