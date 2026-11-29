// 「クイック公開」の処理本体 (app/(admin)/admin/local-actions.ts と管理 API の op で共有)。
//
// モデル: 端末ごとに自動プレイリスト (`自動公開: <端末名>`, deviceLocal) を 1 つ持つ。
//   - アップロード → 選択された各端末の自動プレイリストの末尾に Ad を追加し、端末にそのリストを割り当てる
//   - 同じ Ad row が複数のプレイリストに参照される (PlaylistItem を端末ごとに作る)
// アップロード自体は assets-core.ts の prepareAdsUploadCore を使う (保存先は同じ)。
// ここでは require*() / redirect() は呼ばない。

import { dimensionFields } from '../display';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import type { AuthedUser } from '../auth';
import { prisma } from '../prisma';
import { inferMediaType } from '../ads';
import { removeMedia } from '../media-storage';
import { audit } from '../audit';
import { findOrCreateAutoPlaylistFor } from '../auto-playlist';
import { enqueueConfigRefreshForPlayers } from '../player-refresh';
import { getOpsOrgId, verifyUploadedObject } from './assets-core';
import { MAX_DURATION_SEC, MAX_UPLOAD_BYTES } from '../media-limits';

const QuickPublishSchema = z.object({
  objectPath: z.string().min(1),
  title: z.string().min(1).max(200),
  durationSec: z.number().int().min(1).max(MAX_DURATION_SEC),
  mimeType: z.string(),
  sizeBytes: z.number().int().nonnegative().max(MAX_UPLOAD_BYTES).optional(),
  deviceIds: z.array(z.string().min(1)).min(1),
  // ブラウザで測った幅・高さ (px)。測れなければ送らない (cron が ffmpeg で埋める)
  widthPx: z.number().int().min(1).max(20000).optional(),
  heightPx: z.number().int().min(1).max(20000).optional(),
});

export type QuickPublishInput = {
  objectPath: string;
  title: string;
  durationSec: number;
  mimeType: string;
  sizeBytes?: number;
  deviceIds: string[];
  widthPx?: number;
  heightPx?: number;
};

export async function quickPublishCore(
  user: AuthedUser,
  input: QuickPublishInput,
): Promise<{ adId: string; attachedDeviceCount: number; attachedDeviceIds: string[] }> {
  const parsed = QuickPublishSchema.safeParse(input);
  if (!parsed.success) throw new Error('入力内容に誤りがあります');

  const opsOrgId = await getOpsOrgId();
  if (!parsed.data.objectPath.startsWith(`${opsOrgId}/`)) {
    throw new Error('不正な object path です');
  }

  // 1. 公開できる端末を取得:
  //    - ADMIN: 任意の端末
  //    - LOCAL_ADMIN: createdBy = self
  //    - EDITOR: editorAssignments に self が含まれる端末
  const where =
    user.role === 'ADMIN'
      ? { id: { in: parsed.data.deviceIds } }
      : user.role === 'EDITOR'
        ? {
            id: { in: parsed.data.deviceIds },
            editorAssignments: { some: { editorUserId: user.id } },
          }
        : { id: { in: parsed.data.deviceIds }, createdById: user.id };
  const ownedDevices = await prisma.player.findMany({
    where,
    select: { id: true, name: true },
  });
  if (ownedDevices.length === 0) throw new Error('公開先の端末がありません');
  const sizeBytes = await verifyUploadedObject(parsed.data.objectPath, parsed.data.sizeBytes);

  // EDITOR の自動プレイリストは親 LOCAL_ADMIN が所有者になる (共有)
  const playlistOwnerId = user.role === 'EDITOR' && user.parentAdminId ? user.parentAdminId : user.id;

  // 2. Ad を 1 件だけ作成
  const ad = await prisma.ad.create({
    data: {
      orgId: opsOrgId,
      title: parsed.data.title,
      mediaUrl: parsed.data.objectPath,
      mediaType: inferMediaType(parsed.data.mimeType),
      durationSec: parsed.data.durationSec,
      sizeBytes,
      status: 'APPROVED',
      reviewedById: user.id,
      reviewedAt: new Date(),
      createdById: user.id,
      ...dimensionFields(parsed.data.widthPx, parsed.data.heightPx),
    },
  });

  // 3. 端末ごとに: 自動プレイリストを取得/作成 → 末尾に追加 → 端末を割当
  //    (端末間は独立なので並列に処理する)
  await Promise.all(
    ownedDevices.map(async (dev) => {
      const playlistId = await findOrCreateAutoPlaylistFor(playlistOwnerId, dev.id, dev.name);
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
    }),
  );

  // 公開内容を最大 1 分で端末に届ける (5 分ポーリング待ちを解消)
  await enqueueConfigRefreshForPlayers(
    ownedDevices.map((d) => d.id),
    user,
  );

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
  return {
    adId: ad.id,
    attachedDeviceCount: ownedDevices.length,
    attachedDeviceIds: ownedDevices.map((d) => d.id),
  };
}

// 公開済み Ad を全端末のプレイリストから削除し、Ad 本体・Storage の実体ファイルも消す。
// 自分 (user) が作成した Ad のみ。
export async function unpublishQuickItemCore(user: AuthedUser, adId: string): Promise<void> {
  const ad = await prisma.ad.findUnique({
    where: { id: adId },
    select: { id: true, mediaUrl: true, createdById: true, orgId: true },
  });
  if (!ad || ad.createdById !== user.id) throw new Error('権限がありません');

  // 全プレイリストから外す (1 つの Ad が複数端末の自動プレイリストに入っている可能性)
  await prisma.playlistItem.deleteMany({ where: { adId } });
  await removeMedia([ad.mediaUrl]);
  await prisma.ad.delete({ where: { id: adId } });
  revalidatePath('/admin');
}
