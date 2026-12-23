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
import { requireAdmin } from '@/lib/auth';
import { createEmergencyNoticeCore, stopEmergencyNoticeCore } from '@/lib/admin-ops/emergency-core';
import { prepareAdsUploadCore } from '@/lib/admin-ops/assets-core';
import {
  quickPublishCore,
  unpublishQuickItemCore,
  type QuickPublishInput,
} from '@/lib/admin-ops/quick-publish-core';

// 処理本体は lib/admin-ops/quick-publish-core.ts / assets-core.ts (管理 API の op と共有)。

// アップロード用の署名 URL を発行 (assets/actions.ts の prepareAssetUpload と同形)。
export async function prepareLocalUpload(
  fileName: string,
  mimeType: string,
  sizeBytes: number,
): Promise<{ objectPath: string; signedUrl: string; multipart: boolean }> {
  await requireAdmin();
  return prepareAdsUploadCore({ fileName, mimeType, sizeBytes });
}

// 公開フロー本体: 1 つの Ad を作成し、選択された各端末の自動プレイリストに同時に追加する。
export async function quickPublishToDevices(
  input: QuickPublishInput,
): Promise<{ adId: string; attachedDeviceCount: number }> {
  const user = await requireAdmin();
  const { adId, attachedDeviceCount } = await quickPublishCore(user, input);
  return { adId, attachedDeviceCount };
}

// 公開済み Ad を全端末のプレイリストから削除し、Ad 本体・Storage の実体ファイルも消す。
export async function unpublishQuickItem(adId: string): Promise<void> {
  const user = await requireAdmin();
  await unpublishQuickItemCore(user, adId);
}

// 緊急のお知らせ (lib/admin-ops/emergency-core.ts)。本部 (ローカル管理者) と MatchUp だけ
export async function startEmergencyNotice(message: string, playerIds: string[]): Promise<{ playerCount: number }> {
  const user = await requireAdmin();
  const { playerCount } = await createEmergencyNoticeCore(user, { message, playerIds });
  revalidatePath('/admin');
  return { playerCount };
}

export async function stopEmergencyNotice(id: string): Promise<void> {
  const user = await requireAdmin();
  await stopEmergencyNoticeCore(user, id);
  revalidatePath('/admin');
}
