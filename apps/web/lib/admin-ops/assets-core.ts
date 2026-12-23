// 素材ライブラリ (アセット / フォルダ) 操作の処理本体。
//
// 管理画面のサーバアクション (app/(admin)/admin/assets/actions.ts, local-actions.ts) と
// 管理 API の op (./assets.ts) の両方から呼ぶ。
// ここでは require*() / redirect() は呼ばない (認証・画面遷移は呼び出し側の責務)。

import { dimensionFields } from '../display';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import type { AuthedUser } from '../auth';
import { prisma } from '../prisma';
import { ensureCanManagePlaylist } from '../admin-scope';
import { ensureFacilitySeconds, isUserRestricted } from '../facility-restriction';
import { createMediaUploadUrl, headMedia, multipartAvailable, removeMedia } from '../media-storage';
import { inferMediaType, ALLOWED_MIME } from '../ads';
import { MAX_DURATION_SEC, MAX_UPLOAD_BYTES } from '../media-limits';

// 管理者直接アップロードは MatchUp Operations org の Ad として保存し、自動 APPROVED にする。
export async function getOpsOrgId(): Promise<string> {
  const ops = await prisma.organization.findFirst({ where: { type: 'ADMIN' } });
  if (!ops) throw new Error('MatchUp Operations 組織が見つかりません (seed 未実行?)');
  return ops.id;
}

// ── アップロード (2 段階: 署名 URL 発行 → クライアントが PUT → finalize) ──

const PrepareSchema = z.object({
  fileName: z.string().min(1).max(255),
  mimeType: z.string(),
  sizeBytes: z.number().int().nonnegative().max(MAX_UPLOAD_BYTES),
});

// 素材の保存先 (R2 / Supabase: lib/media-storage.ts) への署名付きアップロード URL を発行する。
// - signedUrl : ファイル本体を 1 回の HTTP PUT で送る先 (API クライアント・小さいファイル)
// - multipart : true なら分割アップロードも使える。管理画面は大きいファイルで
//               app/(admin)/admin/media-upload-actions.ts を使って分割で送る (途中で切れても続きから)
export async function prepareAdsUploadCore(input: {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}): Promise<{ objectPath: string; signedUrl: string; multipart: boolean }> {
  const parsed = PrepareSchema.safeParse(input);
  if (!parsed.success) {
    if (input.sizeBytes > MAX_UPLOAD_BYTES) {
      throw new Error(`ファイルが大きすぎます (上限 ${MAX_UPLOAD_BYTES / 1024 ** 3}GB)`);
    }
    throw new Error('ファイル情報が不正です');
  }
  if (!ALLOWED_MIME.includes(parsed.data.mimeType as (typeof ALLOWED_MIME)[number])) {
    throw new Error('対応していないファイル形式です (mp4/webm/png/jpeg/webp のみ)');
  }

  const opsOrgId = await getOpsOrgId();
  const safeName = parsed.data.fileName.replace(/[^\w.\-]+/g, '_');
  const objectPath = `${opsOrgId}/${Date.now()}_${safeName}`;

  const up = await createMediaUploadUrl(objectPath);
  return { objectPath: up.path, signedUrl: up.signedUrl, multipart: multipartAvailable() };
}

// finalize 時に「本当にアップロードされたか」を確かめ、実際のサイズを返す。
// PUT の失敗に気付かず finalize されると、端末に 404 の素材が配られてしまうため。
// ストレージの一時的なエラーで登録まで止めないよう、確認自体に失敗したら申告値を使う。
export async function verifyUploadedObject(objectPath: string, claimedBytes?: number): Promise<number | null> {
  let head: Awaited<ReturnType<typeof headMedia>>;
  try {
    head = await headMedia(objectPath);
  } catch (e) {
    console.error('[assets] headMedia failed', objectPath, e);
    return claimedBytes ?? null;
  }
  if (!head) throw new Error('アップロードしたファイルが見つかりません。アップロードをやり直してください');
  return head.sizeBytes > 0 ? head.sizeBytes : (claimedBytes ?? null);
}

const FinalizeSchema = z.object({
  objectPath: z.string().min(1),
  title: z.string().min(1).max(200),
  durationSec: z.number().int().min(1).max(MAX_DURATION_SEC),
  mimeType: z.string(),
  // アップロードしたファイルのサイズ。長尺判定に使う (lib/media-limits.ts)。旧クライアントは送らない
  sizeBytes: z.number().int().nonnegative().max(MAX_UPLOAD_BYTES).optional(),
  addToPlaylistId: z.string().optional().nullable(),
  folderId: z.string().optional().nullable(),
  // ブラウザで測った幅・高さ (px)。測れなければ送らない (cron が ffmpeg で埋める)
  widthPx: z.number().int().min(1).max(20000).optional(),
  heightPx: z.number().int().min(1).max(20000).optional(),
});

export type FinalizeAssetInput = {
  objectPath: string;
  title: string;
  durationSec: number;
  mimeType: string;
  sizeBytes?: number;
  addToPlaylistId?: string | null;
  folderId?: string | null;
  widthPx?: number;
  heightPx?: number;
};

export async function finalizeAssetUploadCore(
  user: AuthedUser,
  input: FinalizeAssetInput,
): Promise<{ adId: string }> {
  const parsed = FinalizeSchema.safeParse(input);
  if (!parsed.success) throw new Error('入稿情報に誤りがあります');
  // 制限モードの施設: 画像の秒数は 5〜30 秒の選択肢から
  if (inferMediaType(parsed.data.mimeType) === 'IMAGE' && (await isUserRestricted(user))) {
    ensureFacilitySeconds(parsed.data.durationSec);
  }

  const opsOrgId = await getOpsOrgId();
  if (!parsed.data.objectPath.startsWith(`${opsOrgId}/`)) {
    throw new Error('不正な object path です');
  }
  if (parsed.data.folderId) {
    const f = await prisma.assetFolder.findUnique({ where: { id: parsed.data.folderId } });
    if (!f) throw new Error('指定フォルダが見つかりません');
  }
  if (parsed.data.addToPlaylistId) {
    const p = await prisma.playlist.findUnique({
      where: { id: parsed.data.addToPlaylistId },
      select: { id: true },
    });
    if (!p) throw new Error('追加先のプレイリストが見つかりません');
  }
  const sizeBytes = await verifyUploadedObject(parsed.data.objectPath, parsed.data.sizeBytes);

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
      folderId: parsed.data.folderId ?? null,
      createdById: user.id,
      ...dimensionFields(parsed.data.widthPx, parsed.data.heightPx),
    },
  });

  if (parsed.data.addToPlaylistId) {
    await appendAdToPlaylist(parsed.data.addToPlaylistId, ad.id);
    revalidatePath(`/admin/playlists/${parsed.data.addToPlaylistId}`);
  }

  revalidatePath('/admin/assets');
  return { adId: ad.id };
}

async function appendAdToPlaylist(playlistId: string, adId: string): Promise<string> {
  const last = await prisma.playlistItem.findFirst({
    where: { playlistId },
    orderBy: { orderIndex: 'desc' },
  });
  const item = await prisma.playlistItem.create({
    data: { playlistId, adId, orderIndex: (last?.orderIndex ?? -1) + 1 },
  });
  return item.id;
}

// ── アセット操作 ────────────────────────────────────────────────

const AddToPlaylistSchema = z.object({
  adId: z.string().min(1),
  playlistId: z.string().min(1),
});

export async function addAssetToPlaylistCore(
  user: AuthedUser,
  input: { adId: unknown; playlistId: unknown },
): Promise<{ playlistId: string; itemId: string }> {
  const parsed = AddToPlaylistSchema.safeParse(input);
  if (!parsed.success) throw new Error('プレイリストを選択してください');
  const [ad, playlist] = await Promise.all([
    prisma.ad.findUnique({ where: { id: parsed.data.adId }, select: { id: true } }),
    prisma.playlist.findUnique({ where: { id: parsed.data.playlistId }, select: { id: true } }),
  ]);
  if (!ad) throw new Error('アセットが見つかりません');
  if (!playlist) throw new Error('プレイリストが見つかりません');
  await ensureCanManagePlaylist(user, parsed.data.playlistId);

  const itemId = await appendAdToPlaylist(parsed.data.playlistId, parsed.data.adId);
  revalidatePath(`/admin/playlists/${parsed.data.playlistId}`);
  revalidatePath('/admin/assets');
  return { playlistId: parsed.data.playlistId, itemId };
}

// 呼び出し側でグローバル管理者であることを確認してから呼ぶ。
export async function deleteAssetCore(_user: AuthedUser, adId: string): Promise<void> {
  const opsOrgId = await getOpsOrgId();
  const ad = await prisma.ad.findUnique({ where: { id: adId } });
  if (!ad || ad.orgId !== opsOrgId) {
    throw new Error('管理者アップロードのアセットのみ削除できます');
  }
  await prisma.playlistItem.deleteMany({ where: { adId } });
  await removeMedia([ad.mediaUrl]);
  await prisma.ad.delete({ where: { id: adId } });
  revalidatePath('/admin/assets');
}

// 呼び出し側でグローバル管理者であることを確認してから呼ぶ。ownerId=null で未割当に戻す。
export async function assignAdOwnerCore(
  _user: AuthedUser,
  adId: string,
  ownerId: string | null,
): Promise<void> {
  const opsOrgId = await getOpsOrgId();
  const ad = await prisma.ad.findUnique({ where: { id: adId } });
  if (!ad || ad.orgId !== opsOrgId) {
    throw new Error('管理者アップロードのアセットのみ担当割当できます');
  }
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

export async function moveAdToFolderCore(
  _user: AuthedUser,
  adId: string,
  folderId: string | null,
): Promise<void> {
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

// ── フォルダ操作 ────────────────────────────────────────────────

const FolderNameSchema = z.string().min(1).max(100);

async function assertFolderExists(folderId: string): Promise<void> {
  const f = await prisma.assetFolder.findUnique({ where: { id: folderId }, select: { id: true } });
  if (!f) throw new Error('フォルダが見つかりません');
}

export async function createFolderCore(
  _user: AuthedUser,
  input: { parentId: string | null; name: string },
): Promise<{ folderId: string }> {
  const name = FolderNameSchema.safeParse(input.name);
  if (!name.success) throw new Error('フォルダ名を入力してください');

  if (input.parentId) {
    const parent = await prisma.assetFolder.findUnique({ where: { id: input.parentId } });
    if (!parent) throw new Error('親フォルダが見つかりません');
  }
  const folder = await prisma.assetFolder.create({
    data: { name: name.data, parentId: input.parentId ?? null },
  });
  revalidatePath('/admin/assets');
  return { folderId: folder.id };
}

export async function renameFolderCore(
  _user: AuthedUser,
  folderId: string,
  name: string,
): Promise<void> {
  const parsed = FolderNameSchema.safeParse(name);
  if (!parsed.success) throw new Error('フォルダ名を入力してください');
  await assertFolderExists(folderId);
  await prisma.assetFolder.update({
    where: { id: folderId },
    data: { name: parsed.data },
  });
  revalidatePath('/admin/assets');
}

export async function deleteFolderCore(_user: AuthedUser, folderId: string): Promise<void> {
  await assertFolderExists(folderId);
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

// フォルダを別の親の下へ移す (newParentId=null で最上位へ)。ループ防止チェック付き。
export async function moveFolderCore(
  _user: AuthedUser,
  folderId: string,
  newParentId: string | null,
): Promise<void> {
  if (folderId === newParentId) throw new Error('自分自身は親にできません');
  await assertFolderExists(folderId);
  if (newParentId) {
    const parent = await prisma.assetFolder.findUnique({
      where: { id: newParentId },
      select: { id: true },
    });
    if (!parent) throw new Error('移動先フォルダが見つかりません');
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
