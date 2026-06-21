'use server';

// ローカル管理者ダッシュボードの「クイック公開」フロー用 server actions。
//
// 設計:
// - ローカル管理者ごとに 1 つの自動プレイリスト (`自動公開: <email>`) を裏で保持
// - アップロード → 自動プレイリスト末尾に追加 → 選択された端末を全部このプレイリストに割当
// - ユーザーには「プレイリスト」概念は見せず、「公開」というアクションだけ提示
//
// 直接アップロードは Supabase Storage 署名 URL (prepareAssetUpload) を再利用する。
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { inferMediaType, ALLOWED_MIME } from '@/lib/ads';
import { createAdminClient } from '@/lib/supabase/admin';
import { audit } from '@/lib/audit';

async function getOpsOrgId(): Promise<string> {
  const org = await prisma.organization.findFirst({ where: { type: 'ADMIN' } });
  if (!org) throw new Error('管理者組織が見つかりません');
  return org.id;
}

// ローカル管理者用の自動プレイリスト ID。無ければ作成。
async function findOrCreateAutoPlaylist(userId: string, userEmail: string): Promise<string> {
  const name = `自動公開: ${userEmail}`;
  const existing = await prisma.playlist.findFirst({
    where: { createdById: userId, name },
    select: { id: true },
  });
  if (existing) return existing.id;
  const created = await prisma.playlist.create({
    data: { name, createdById: userId },
    select: { id: true },
  });
  return created.id;
}

// アップロード用の署名 URL を発行 (admin/assets/actions.ts の prepareAssetUpload と同等)。
// 別のモジュールから呼ばせるとサーバアクションの循環依存になりがちなので、
// 同じロジックをローカル用に再実装する。
const PrepareSchema = z.object({
  fileName: z.string().min(1).max(255),
  mimeType: z.string(),
  sizeBytes: z.number().int().nonnegative().max(50 * 1024 * 1024),
});

export async function prepareLocalUpload(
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
  const { data, error } = await supabase.storage.from('ads').createSignedUploadUrl(objectPath);
  if (error || !data) throw new Error(`署名URL発行失敗: ${error?.message ?? 'unknown'}`);
  return { objectPath: data.path, token: data.token };
}

// 公開フロー本体: Ad 作成 + 自動プレイリスト追加 + 端末割当。
const QuickPublishSchema = z.object({
  objectPath: z.string().min(1),
  title: z.string().min(1).max(200),
  durationSec: z.number().int().min(1).max(600),
  mimeType: z.string(),
  // ローカル管理者が所有している端末 ID リスト (UI で選択された)
  deviceIds: z.array(z.string().min(1)).min(1),
});

export async function quickPublishToDevices(input: {
  objectPath: string;
  title: string;
  durationSec: number;
  mimeType: string;
  deviceIds: string[];
}): Promise<{ adId: string; playlistId: string; attachedDeviceCount: number }> {
  const user = await requireAdmin();
  const parsed = QuickPublishSchema.safeParse(input);
  if (!parsed.success) throw new Error('入力内容に誤りがあります');

  const opsOrgId = await getOpsOrgId();
  if (!parsed.data.objectPath.startsWith(`${opsOrgId}/`)) {
    throw new Error('不正な object path です');
  }

  // 1. 自動プレイリストを取得 (または作成)
  const playlistId = await findOrCreateAutoPlaylist(user.id, user.email);

  // 2. Ad 作成
  const ad = await prisma.ad.create({
    data: {
      orgId: opsOrgId,
      title: parsed.data.title,
      mediaUrl: parsed.data.objectPath,
      mediaType: inferMediaType(parsed.data.mimeType),
      durationSec: parsed.data.durationSec,
      status: 'APPROVED',
      reviewedById: user.id,
      reviewedAt: new Date(),
      createdById: user.id,
    },
  });

  // 3. 自動プレイリスト末尾に追加
  const last = await prisma.playlistItem.findFirst({
    where: { playlistId },
    orderBy: { orderIndex: 'desc' },
    select: { orderIndex: true },
  });
  await prisma.playlistItem.create({
    data: {
      playlistId,
      adId: ad.id,
      orderIndex: (last?.orderIndex ?? -1) + 1,
    },
  });

  // 4. 端末を自動プレイリストに割当 (createdById でフィルタしてセキュリティ確保)
  const updated = await prisma.player.updateMany({
    where: { id: { in: parsed.data.deviceIds }, createdById: user.id },
    data: { mode: 'PLAYLIST', assignedPlaylistId: playlistId },
  });

  await audit({
    user,
    action: 'PLAYER_COMMAND_ISSUED',
    targetKind: 'ad',
    targetId: ad.id,
    meta: {
      kind: 'quick_publish',
      playlistId,
      deviceIds: parsed.data.deviceIds,
      attachedDeviceCount: updated.count,
      title: parsed.data.title,
    },
  });

  revalidatePath('/admin');
  revalidatePath('/admin/players');
  return { adId: ad.id, playlistId, attachedDeviceCount: updated.count };
}

// 直近公開リストの「削除」ボタンから呼ばれる。Ad を自動プレイリストから外す。
// Ad 本体も削除して storage からも消す (ローカル管理者の作業領域なので完全削除でよい)。
export async function unpublishQuickItem(adId: string): Promise<void> {
  const user = await requireAdmin();
  const ad = await prisma.ad.findUnique({
    where: { id: adId },
    select: { id: true, mediaUrl: true, createdById: true, orgId: true },
  });
  if (!ad || ad.createdById !== user.id) throw new Error('権限がありません');

  await prisma.playlistItem.deleteMany({ where: { adId } });
  const supabase = createAdminClient();
  await supabase.storage.from('ads').remove([ad.mediaUrl]);
  await prisma.ad.delete({ where: { id: adId } });
  revalidatePath('/admin');
}
