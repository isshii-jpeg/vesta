// 変更履歴からの「元に戻す」(MatchUp 専用)。
// 端末設定の変更 (AuditAction=PLAYER_SETTINGS_CHANGED, meta.field と before/after) を、
// その変更の前の値に書き戻す。書き戻し自体も同じ形で記録し (戻した結果をさらに戻せる)、
// SETTINGS_REVERTED にどの記録を戻したかを残す。

import type { Prisma, PlayerMode } from '@prisma/client';
import type { AuthedUser } from '../auth';
import { prisma } from '../prisma';
import { audit, auditPlayerSetting } from '../audit';
import { enqueueConfigRefreshForPlayers } from '../player-refresh';

export const REVERTABLE_FIELDS = ['mode', 'display', 'assignment', 'schedule', 'playlistSlots', 'adInsertion', 'wbgt'] as const;
type Field = (typeof REVERTABLE_FIELDS)[number];

function rec(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
}
const json = (v: unknown, fallback: Prisma.InputJsonValue): Prisma.InputJsonValue =>
  v === null || v === undefined ? fallback : (v as Prisma.InputJsonValue);

export async function revertSettingChangeCore(user: AuthedUser, auditId: string): Promise<{ playerId: string }> {
  if (user.role !== 'ADMIN') throw new Error('元に戻すのは MatchUp が行います');
  const row = await prisma.auditLog.findUnique({ where: { id: auditId } });
  if (!row || row.action !== 'PLAYER_SETTINGS_CHANGED' || row.targetKind !== 'player' || !row.targetId) {
    throw new Error('戻せる変更ではありません');
  }
  const meta = rec(row.metaJson);
  const field = meta.field as Field;
  if (!(REVERTABLE_FIELDS as readonly string[]).includes(field) || !('before' in meta)) {
    throw new Error('この変更は前の値が記録されていないため戻せません');
  }
  const playerId = row.targetId;
  const player = await prisma.player.findUnique({ where: { id: playerId } });
  if (!player) throw new Error('端末が見つかりません (削除済み)');
  const before = meta.before;

  let current: unknown;
  let data: Prisma.PlayerUpdateInput;
  switch (field) {
    case 'mode':
      if (before !== 'PLAYLIST' && before !== 'DYNAMIC') throw new Error('前の値が読めません');
      current = player.mode;
      data = { mode: before as PlayerMode };
      break;
    case 'display':
      current = player.displayJson;
      data = { displayJson: json(before, {}) };
      break;
    case 'schedule':
      current = player.activeScheduleJson;
      data = { activeScheduleJson: json(before, {}) };
      break;
    case 'playlistSlots':
      current = player.playlistSlotsJson;
      data = { playlistSlotsJson: json(before, []) };
      break;
    case 'wbgt':
      current = player.wbgtConfigJson;
      data = { wbgtConfigJson: json(before, {}) };
      break;
    case 'assignment': {
      const b = rec(before);
      const pl = typeof b.assignedPlaylistId === 'string' ? b.assignedPlaylistId : null;
      const rs = typeof b.assignedRulesetId === 'string' ? b.assignedRulesetId : null;
      if (pl && !(await prisma.playlist.findUnique({ where: { id: pl }, select: { id: true } }))) {
        throw new Error('戻し先のプレイリストは削除されています');
      }
      if (rs && !(await prisma.ruleset.findUnique({ where: { id: rs }, select: { id: true } }))) {
        throw new Error('戻し先のルールセットは削除されています');
      }
      current = { assignedPlaylistId: player.assignedPlaylistId, assignedRulesetId: player.assignedRulesetId };
      data = {
        assignedPlaylist: pl ? { connect: { id: pl } } : { disconnect: true },
        assignedRuleset: rs ? { connect: { id: rs } } : { disconnect: true },
      };
      break;
    }
    case 'adInsertion': {
      const b = rec(before);
      current = { excluded: player.adInsertionExcluded, override: player.adInsertionOverrideJson };
      data = { adInsertionExcluded: b.excluded === true, adInsertionOverrideJson: json(b.override, {}) };
      break;
    }
  }

  await prisma.player.update({ where: { id: playerId }, data });
  await auditPlayerSetting(user, playerId, field, current, before);
  await audit({
    user,
    action: 'SETTINGS_REVERTED',
    targetKind: 'player',
    targetId: playerId,
    meta: { revertedAuditId: auditId, field },
  });
  await enqueueConfigRefreshForPlayers([playerId], user);
  return { playerId };
}
