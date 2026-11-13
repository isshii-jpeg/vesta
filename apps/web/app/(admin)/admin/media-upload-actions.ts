'use server';

// 管理画面からの大きなファイルの分割アップロード (R2 のみ)。
// 流れ: prepareAssetUpload / prepareLocalUpload で objectPath を受け取る (multipart: true のとき)
//   → startMultipartUpload でパートごとの署名 URL → ブラウザが各パートを PUT
//   → completeMultipartUpload で 1 つのファイルに結合 → 従来どおり finalize
// クライアント側は lib/client-upload.ts の uploadMediaFile。

import { z } from 'zod';
import { requireAdmin } from '@/lib/auth';
import { getOpsOrgId } from '@/lib/admin-ops/assets-core';
import { MAX_UPLOAD_BYTES } from '@/lib/media-limits';
import {
  abortMultipartMediaUpload,
  completeMultipartMediaUpload,
  createMultipartMediaUpload,
  type MultipartUpload,
} from '@/lib/media-storage';

// 管理者アップロードの objectPath は必ず運営 org 配下 (prepareAdsUploadCore が発行したもの)
async function assertOwnPath(objectPath: string): Promise<void> {
  await requireAdmin();
  const opsOrgId = await getOpsOrgId();
  if (!objectPath.startsWith(`${opsOrgId}/`)) throw new Error('不正な object path です');
}

const StartSchema = z.object({
  objectPath: z.string().min(1).max(600),
  mimeType: z.string().min(1).max(100),
  sizeBytes: z.number().int().positive().max(MAX_UPLOAD_BYTES),
});

export async function startMultipartUpload(
  objectPath: string,
  mimeType: string,
  sizeBytes: number,
): Promise<MultipartUpload> {
  const d = StartSchema.parse({ objectPath, mimeType, sizeBytes });
  await assertOwnPath(d.objectPath);
  return createMultipartMediaUpload(d.objectPath, d.mimeType, d.sizeBytes);
}

const CompleteSchema = z.object({
  objectPath: z.string().min(1).max(600),
  uploadId: z.string().min(1).max(1000),
  parts: z
    .array(z.object({ partNumber: z.number().int().min(1).max(10000), etag: z.string().min(1).max(200) }))
    .min(1)
    .max(10000),
});

export async function completeMultipartUpload(
  objectPath: string,
  uploadId: string,
  parts: { partNumber: number; etag: string }[],
): Promise<void> {
  const d = CompleteSchema.parse({ objectPath, uploadId, parts });
  await assertOwnPath(d.objectPath);
  await completeMultipartMediaUpload(d.objectPath, d.uploadId, d.parts);
}

export async function abortMultipartUpload(objectPath: string, uploadId: string): Promise<void> {
  await assertOwnPath(objectPath);
  await abortMultipartMediaUpload(objectPath, uploadId);
}
