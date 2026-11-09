'use server';

// 処理本体は lib/admin-ops/assets-core.ts (管理 API の op と共有)。
// ここでは認証 → FormData/引数の読み取り → core 呼び出し → 画面遷移 だけを行う。
//
// 管理者直接アップロード:
// MatchUp Operations org の Ad として保存し、自動 APPROVED にする。
// 広告主入稿フロー (advertiser/ads/new) と同じ2段階アップロードを admin 経路で再実装。

import { redirect } from 'next/navigation';
import { requireAdmin, requireGlobalAdmin } from '@/lib/auth';
import {
  addAssetToPlaylistCore,
  assignAdOwnerCore,
  createFolderCore,
  deleteAssetCore,
  deleteFolderCore,
  finalizeAssetUploadCore,
  moveAdToFolderCore,
  moveFolderCore,
  prepareAdsUploadCore,
  renameFolderCore,
  type FinalizeAssetInput,
} from '@/lib/admin-ops/assets-core';

export async function prepareAssetUpload(
  fileName: string,
  mimeType: string,
  sizeBytes: number,
): Promise<{ objectPath: string; token: string }> {
  await requireAdmin();
  const { objectPath, token } = await prepareAdsUploadCore({ fileName, mimeType, sizeBytes });
  return { objectPath, token };
}

export async function finalizeAssetUpload(input: FinalizeAssetInput): Promise<{ adId: string }> {
  const admin = await requireAdmin();
  return finalizeAssetUploadCore(admin, input);
}

export async function addAssetToPlaylist(formData: FormData) {
  const admin = await requireAdmin();
  const { playlistId } = await addAssetToPlaylistCore(admin, {
    adId: formData.get('adId'),
    playlistId: formData.get('playlistId'),
  });
  redirect(`/admin/playlists/${playlistId}`);
}

// アセット削除はグローバル管理者のみ。
export async function deleteAsset(adId: string) {
  const admin = await requireGlobalAdmin();
  await deleteAssetCore(admin, adId);
}

// アセット (Ad) の担当 (createdById) をグローバル管理者が変更する。
// 広告主アップロードの Ad には使えない (orgId が広告主 org)。
export async function assignAdOwner(adId: string, formData: FormData) {
  const admin = await requireGlobalAdmin();
  const raw = formData.get('ownerId');
  const ownerId = typeof raw === 'string' && raw.trim() !== '' ? raw : null;
  await assignAdOwnerCore(admin, adId, ownerId);
}

// ── フォルダ操作 ────────────────────────────────────────────────

export async function createFolder(input: { parentId: string | null; name: string }) {
  const admin = await requireAdmin();
  await createFolderCore(admin, input);
}

export async function renameFolder(folderId: string, name: string) {
  const admin = await requireAdmin();
  await renameFolderCore(admin, folderId, name);
}

export async function deleteFolder(folderId: string) {
  const admin = await requireAdmin();
  await deleteFolderCore(admin, folderId);
}

export async function moveAdToFolder(adId: string, folderId: string | null) {
  const admin = await requireAdmin();
  await moveAdToFolderCore(admin, adId, folderId);
}

// 将来のフォルダ移動 (ドラッグ) 用に予約: ループ防止チェック付き
export async function moveFolder(folderId: string, newParentId: string | null) {
  const admin = await requireAdmin();
  await moveFolderCore(admin, folderId, newParentId);
}
