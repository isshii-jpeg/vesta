'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { requireAdmin, requireGlobalAdmin } from '@/lib/auth';
import { ensureCanManageAd } from '@/lib/admin-scope';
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
  folderId: z.string().optional().nullable(),
});

export async function finalizeAssetUpload(input: {
  objectPath: string;
  title: string;
  durationSec: number;
  mimeType: string;
  addToPlaylistId?: string | null;
  folderId?: string | null;
}): Promise<{ adId: string }> {
  const admin = await requireAdmin();
  const parsed = FinalizeSchema.safeParse(input);
  if (!parsed.success) throw new Error('入稿情報に誤りがあります');

  const opsOrgId = await getOpsOrgId();
  if (!parsed.data.objectPath.startsWith(`${opsOrgId}/`)) {
    throw new Error('不正な object path です');
  }
  if (parsed.data.folderId) {
    const f = await prisma.assetFolder.findUnique({ where: { id: parsed.data.folderId } });
    if (!f) throw new Error('指定フォルダが見つかりません');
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
      folderId: parsed.data.folderId ?? null,
      createdById: admin.id,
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

// アセット削除はグローバル管理者のみ。
export async function deleteAsset(adId: string) {
  await requireGlobalAdmin();
  const opsOrgId = await getOpsOrgId();
  const ad = await prisma.ad.findUnique({ where: { id: adId } });
  if (!ad || ad.orgId !== opsOrgId) {
    throw new Error('管理者アップロードのアセットのみ削除できます');
  }
  await prisma.playlistItem.deleteMany({ where: { adId } });
  const supabase = createAdminClient();
  await supabase.storage.from('ads').remove([ad.mediaUrl]);
  await prisma.ad.delete({ where: { id: adId } });
  revalidatePath('/admin/assets');
}

// アセット (Ad) の担当 (createdById) をグローバル管理者が変更する。
// 広告主アップロードの Ad には使えない (orgId が広告主 org)。
export async function assignAdOwner(adId: string, formData: FormData) {
  await requireGlobalAdmin();
  const opsOrgId = await getOpsOrgId();
  const ad = await prisma.ad.findUnique({ where: { id: adId } });
  if (!ad || ad.orgId !== opsOrgId) {
    throw new Error('管理者アップロードのアセットのみ担当割当できます');
  }
  const raw = formData.get('ownerId');
  const ownerId = typeof raw === 'string' && raw.trim() !== '' ? raw : null;
  if (ownerId) {
    const u = await prisma.user.findUnique({
      where: { id: ownerId },
      select: { role: true },
    });
    if (!u || (u.role !== 'ADMIN' && u.role !== 'LOCAL_ADMIN')) {
      throw new Error('指定された管理者ユーザーが見つかりません');
    }
  }
  await prisma.ad.update({ where: { id: adId }, data: { createdById: ownerId } });
  revalidatePath('/admin/assets');
}

// ── フォルダ操作 ────────────────────────────────────────────────

const FolderNameSchema = z.string().min(1).max(100);

export async function createFolder(input: { parentId: string | null; name: string }) {
  await requireAdmin();
  const name = FolderNameSchema.safeParse(input.name);
  if (!name.success) throw new Error('フォルダ名を入力してください');

  if (input.parentId) {
    const parent = await prisma.assetFolder.findUnique({ where: { id: input.parentId } });
    if (!parent) throw new Error('親フォルダが見つかりません');
  }
  await prisma.assetFolder.create({
    data: { name: name.data, parentId: input.parentId ?? null },
  });
  revalidatePath('/admin/assets');
}

export async function renameFolder(folderId: string, name: string) {
  await requireAdmin();
  const parsed = FolderNameSchema.safeParse(name);
  if (!parsed.success) throw new Error('フォルダ名を入力してください');
  await prisma.assetFolder.update({
    where: { id: folderId },
    data: { name: parsed.data },
  });
  revalidatePath('/admin/assets');
}

export async function deleteFolder(folderId: string) {
  await requireAdmin();
  const [childCount, adCount] = await Promise.all([
    prisma.assetFolder.count({ where: { parentId: folderId } }),
    prisma.ad.count({ where: { folderId } }),
  ]);
  if (childCount + adCount > 0) {
    throw new Error('空のフォルダのみ削除できます (中のアセット/フォルダを先に移動してください)');
  }
  await prisma.assetFolder.delete({ where: { id: folderId } });
  revalidatePath('/admin/assets');
}

// 子孫 (再帰) を含むフォルダIDセットを取得 — 自分自身を含む
async function collectDescendantFolderIds(folderId: string): Promise<Set<string>> {
  const result = new Set<string>([folderId]);
  const queue: string[] = [folderId];
  while (queue.length > 0) {
    const batch = queue.splice(0, queue.length);
    const children = await prisma.assetFolder.findMany({
      where: { parentId: { in: batch } },
      select: { id: true },
    });
    for (const c of children) {
      if (!result.has(c.id)) {
        result.add(c.id);
        queue.push(c.id);
      }
    }
  }
  return result;
}

export async function moveAdToFolder(adId: string, folderId: string | null) {
  await requireAdmin();
  const opsOrgId = await getOpsOrgId();
  const ad = await prisma.ad.findUnique({ where: { id: adId } });
  if (!ad) throw new Error('アセットが見つかりません');
  if (ad.orgId !== opsOrgId) {
    throw new Error('広告主入稿アセットはフォルダ移動できません');
  }
  if (folderId) {
    const f = await prisma.assetFolder.findUnique({ where: { id: folderId } });
    if (!f) throw new Error('移動先フォルダが見つかりません');
  }
  await prisma.ad.update({ where: { id: adId }, data: { folderId } });
  revalidatePath('/admin/assets');
}

// 将来のフォルダ移動 (ドラッグ) 用に予約: ループ防止チェック付き
export async function moveFolder(folderId: string, newParentId: string | null) {
  await requireAdmin();
  if (folderId === newParentId) throw new Error('自分自身は親にできません');
  if (newParentId) {
    const descendants = await collectDescendantFolderIds(folderId);
    if (descendants.has(newParentId)) {
      throw new Error('子孫フォルダを親にすることはできません');
    }
  }
  await prisma.assetFolder.update({
    where: { id: folderId },
    data: { parentId: newParentId },
  });
  revalidatePath('/admin/assets');
}
