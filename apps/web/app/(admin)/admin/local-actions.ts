'use server';

// ローカル管理者ダッシュボードの「クイック公開」フロー用 server actions。
//
// モデル: 端末ごとに自動プレイリスト (`自動公開: <端末名>`) を 1 つ持つ。
//   - アップロード → 選択された各端末の自動プレイリストの末尾に Ad を追加
//   - 同じ Ad row が複数のプレイリストに参照される (PlaylistItem を端末ごとに作る)
//   - 「端末ごとに違う内容が出る」要件にもこの形で対応できる
//
// 例: A,B,C に共通アド + A だけに別アド を順に公開すると
//   A の自動プレイリスト: [共通, A限定]
//   B/C の自動プレイリスト: [共通]
//
// ユーザーには「プレイリスト」概念は見せず、「公開」というアクションだけ提示する。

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

// 命名規約: `自動公開: <端末名>`。複数のローカル管理者が共同で使うケースは
// 想定せず、Player.createdById = local admin の 1 対 1 関係を前提とする
// (createdById で playlist owner を引っぱれる)。
function autoPlaylistName(playerName: string): string {
  return `自動公開: ${playerName}`;
}

async function findOrCreateAutoPlaylistFor(
  userId: string,
  playerId: string,
  playerName: string,
): Promise<string> {
  const name = autoPlaylistName(playerName);
  // 端末名の変更にも追従できるよう、まずは端末の assignedPlaylistId を確認
  const player = await prisma.player.findUnique({
    where: { id: playerId },
    select: { assignedPlaylistId: true, assignedPlaylist: { select: { createdById: true, name: true } } },
  });
  if (player?.assignedPlaylistId && player.assignedPlaylist?.createdById === userId) {
    // この端末は既に自分の自動プレイリストを持っている。名前が古ければ更新
    if (player.assignedPlaylist.name !== name) {
      await prisma.playlist.update({ where: { id: player.assignedPlaylistId }, data: { name } });
    }
    return player.assignedPlaylistId;
  }
  // 新規作成
  const created = await prisma.playlist.create({
    data: { name, createdById: userId },
    select: { id: true },
  });
  return created.id;
}

// アップロード用の署名 URL を発行 (assets/actions.ts の prepareAssetUpload と同形)。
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

// 公開フロー本体: 1 つの Ad を作成し、選択された各端末の自動プレイリストに同時に追加する。
const QuickPublishSchema = z.object({
  objectPath: z.string().min(1),
  title: z.string().min(1).max(200),
  durationSec: z.number().int().min(1).max(600),
  mimeType: z.string(),
  deviceIds: z.array(z.string().min(1)).min(1),
});

export async function quickPublishToDevices(input: {
  objectPath: string;
  title: string;
  durationSec: number;
  mimeType: string;
  deviceIds: string[];
}): Promise<{ adId: string; attachedDeviceCount: number }> {
  const user = await requireAdmin();
  const parsed = QuickPublishSchema.safeParse(input);
  if (!parsed.success) throw new Error('入力内容に誤りがあります');

  const opsOrgId = await getOpsOrgId();
  if (!parsed.data.objectPath.startsWith(`${opsOrgId}/`)) {
    throw new Error('不正な object path です');
  }

  // 1. このローカル管理者が所有している端末だけを許可
  const ownedDevices = await prisma.player.findMany({
    where: { id: { in: parsed.data.deviceIds }, createdById: user.id },
    select: { id: true, name: true },
  });
  if (ownedDevices.length === 0) throw new Error('公開先の端末がありません');

  // 2. Ad を 1 件だけ作成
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

  // 3. 端末ごとに: 自動プレイリストを取得/作成 → 末尾に追加 → 端末を割当
  for (const dev of ownedDevices) {
    const playlistId = await findOrCreateAutoPlaylistFor(user.id, dev.id, dev.name);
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
    await prisma.player.update({
      where: { id: dev.id },
      data: { mode: 'PLAYLIST', assignedPlaylistId: playlistId },
    });
  }

  await audit({
    user,
    action: 'PLAYER_COMMAND_ISSUED',
    targetKind: 'ad',
    targetId: ad.id,
    meta: {
      kind: 'quick_publish',
      deviceIds: ownedDevices.map((d) => d.id),
      attachedDeviceCount: ownedDevices.length,
      title: parsed.data.title,
    },
  });

  revalidatePath('/admin');
  revalidatePath('/admin/players');
  return { adId: ad.id, attachedDeviceCount: ownedDevices.length };
}

// 公開済み Ad を全端末のプレイリストから削除し、Ad 本体・Storage の実体ファイルも消す。
export async function unpublishQuickItem(adId: string): Promise<void> {
  const user = await requireAdmin();
  const ad = await prisma.ad.findUnique({
    where: { id: adId },
    select: { id: true, mediaUrl: true, createdById: true, orgId: true },
  });
  if (!ad || ad.createdById !== user.id) throw new Error('権限がありません');

  // 全プレイリストから外す (1 つの Ad が複数端末の自動プレイリストに入っている可能性)
  await prisma.playlistItem.deleteMany({ where: { adId } });
  const supabase = createAdminClient();
  await supabase.storage.from('ads').remove([ad.mediaUrl]);
  await prisma.ad.delete({ where: { id: adId } });
  revalidatePath('/admin');
}
