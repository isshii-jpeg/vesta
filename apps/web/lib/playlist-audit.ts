// プレイリスト内容の変更 (追加/削除/並べ替え/秒数・トランジション変更) を
// AuditLog に記録するヘルパ。グローバル管理者ダッシュボードの「店舗の更新」
// フィードと「今日のレポート」メールの材料になる。
//
// 'use server' ファイル (playlists/actions.ts) から使うため分離している。
import { prisma } from './prisma';
import { audit } from './audit';
import type { AuthedUser } from './auth';

export type PlaylistChangeOp = 'add' | 'remove' | 'reorder' | 'update';

const OP_LABEL: Record<PlaylistChangeOp, string> = {
  add: '追加',
  remove: '削除',
  reorder: '並べ替え',
  update: '再生設定変更',
};

export function describePlaylistChange(meta: {
  op?: string;
  adTitle?: string;
  playlistName?: string;
  deviceNames?: string[];
}): string {
  const op = OP_LABEL[(meta.op as PlaylistChangeOp) ?? 'update'] ?? meta.op ?? '変更';
  const target = meta.adTitle ? `「${meta.adTitle}」を` : '';
  const where =
    meta.deviceNames && meta.deviceNames.length > 0
      ? meta.deviceNames.join(', ')
      : meta.playlistName ?? 'プレイリスト';
  return `${where}: ${target}${op}`;
}

// 影響範囲 (プレイリスト名 + 割当端末名) を解決して監査ログを書く。
// audit() 同様、失敗しても本処理は止めない。
export async function auditPlaylistChange(
  user: AuthedUser,
  playlistId: string,
  op: PlaylistChangeOp,
  extra: { adId?: string; adTitle?: string } = {},
): Promise<void> {
  try {
    const playlist = await prisma.playlist.findUnique({
      where: { id: playlistId },
      select: {
        name: true,
        deviceLocal: true,
        players: { select: { name: true, location: true } },
      },
    });
    await audit({
      user,
      action: 'PLAYLIST_ITEM_CHANGED',
      targetKind: 'playlist',
      targetId: playlistId,
      meta: {
        op,
        playlistName: playlist?.name,
        deviceLocal: playlist?.deviceLocal ?? false,
        deviceNames: playlist?.players.map((p) => p.location || p.name) ?? [],
        ...(extra.adId ? { adId: extra.adId } : {}),
        ...(extra.adTitle ? { adTitle: extra.adTitle } : {}),
      },
    });
  } catch (e) {
    console.error('[playlist-audit] failed:', e);
  }
}
