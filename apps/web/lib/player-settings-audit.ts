// 端末設定の変更履歴 (AuditAction=PLAYER_SETTINGS_CHANGED) の読み出しと要約。
//
// 記録するだけでは「誰がこのスロットを入れたのか」に答えられないので、端末詳細
// ページに出すところまでをここで用意する。

import { prisma } from './prisma';
import { parsePlaylistSlots, type PlaylistSlot } from './playlist-slots';

export type PlayerSettingChange = {
  id: string;
  at: Date;
  by: string;
  field: string;
  summary: string;
  playerId: string;
  // 前の値が記録されていて「元に戻す」ができるか
  revertable: boolean;
};

const FIELD_LABEL: Record<string, string> = {
  assignment: '割当',
  playlistSlots: '時間帯スロット',
  mode: 'モード',
  schedule: '稼働スケジュール',
  adInsertion: '広告挿入',
  display: '画面設定',
  wbgt: '熱中症指数',
};

function displaySummary(raw: unknown): string {
  const v = asRecord(raw);
  if (typeof v.aspect !== 'string') return '未設定';
  const rot = typeof v.rotation === 'number' && v.rotation !== 0 ? ` ${v.rotation}°` : '';
  const by = v.rotateBy === 'CSS' ? ' (CSS 回転)' : '';
  return `${v.aspect}${rot}${by}`;
}

function adInsertionSummary(raw: unknown): string {
  const v = asRecord(raw);
  if (v.excluded === true) return '除外';
  const everyN = asRecord(v.override).everyN;
  return typeof everyN === 'number' ? `${everyN} 本ごと (個別設定)` : '全体ルール';
}

function slotsSummary(raw: unknown): string {
  const slots: PlaylistSlot[] = parsePlaylistSlots(raw);
  if (slots.length === 0) return 'なし';
  return slots
    .map(
      (s) =>
        `${String(s.fromHour).padStart(2, '0')}:00-${String(s.toHour).padStart(2, '0')}:00`,
    )
    .join(', ');
}

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
}

// playerId を null にすると全端末の変更 (MatchUp の変更履歴画面)
export async function loadPlayerSettingChanges(
  playerId: string | null,
  take = 8,
): Promise<PlayerSettingChange[]> {
  const rows = await prisma.auditLog.findMany({
    where: {
      action: 'PLAYER_SETTINGS_CHANGED',
      targetKind: 'player',
      ...(playerId ? { targetId: playerId } : {}),
    },
    orderBy: { occurredAt: 'desc' },
    take,
    select: { id: true, occurredAt: true, userEmail: true, metaJson: true, targetId: true },
  });

  // 割当の before/after はプレイリスト ID なので、名前に解決してから出す
  const playlistIds = new Set<string>();
  for (const r of rows) {
    const meta = asRecord(r.metaJson);
    if (meta.field !== 'assignment') continue;
    for (const side of [meta.before, meta.after]) {
      const id = asRecord(side).assignedPlaylistId;
      if (typeof id === 'string') playlistIds.add(id);
    }
  }
  const names = new Map<string, string>();
  if (playlistIds.size > 0) {
    const pls = await prisma.playlist.findMany({
      where: { id: { in: [...playlistIds] } },
      select: { id: true, name: true },
    });
    for (const p of pls) names.set(p.id, p.name);
  }
  const nameOf = (id: unknown): string =>
    typeof id === 'string' ? (names.get(id) ?? '(削除済み)') : '未割当';

  return rows.map((r) => {
    const meta = asRecord(r.metaJson);
    const field = typeof meta.field === 'string' ? meta.field : 'unknown';
    let summary: string;
    switch (field) {
      case 'assignment':
        summary = `${nameOf(asRecord(meta.before).assignedPlaylistId)} → ${nameOf(
          asRecord(meta.after).assignedPlaylistId,
        )}`;
        break;
      case 'playlistSlots':
        summary = `${slotsSummary(meta.before)} → ${slotsSummary(meta.after)}`;
        break;
      case 'mode':
        summary = `${String(meta.before ?? '—')} → ${String(meta.after ?? '—')}`;
        break;
      case 'schedule': {
        const rulesOf = (v: unknown) => {
          const rules = asRecord(v).rules;
          return Array.isArray(rules) ? `${rules.length} 件のルール` : '常時稼働';
        };
        summary = `${rulesOf(meta.before)} → ${rulesOf(meta.after)}`;
        break;
      }
      case 'adInsertion':
        summary = `${adInsertionSummary(meta.before)} → ${adInsertionSummary(meta.after)}`;
        break;
      case 'display':
        summary = `${displaySummary(meta.before)} → ${displaySummary(meta.after)}`;
        break;
      case 'wbgt': {
        const w = (v: unknown) => {
          const r = asRecord(v);
          return r.enabled === true ? `表示 (${String(r.prefecture ?? '地点未設定')})` : '非表示';
        };
        summary = `${w(meta.before)} → ${w(meta.after)}`;
        break;
      }
      default:
        summary = '—';
    }
    return {
      id: r.id,
      at: r.occurredAt,
      by: r.userEmail ?? 'システム',
      field: FIELD_LABEL[field] ?? field,
      summary,
      playerId: r.targetId ?? '',
      revertable: field in FIELD_LABEL && 'before' in meta,
    };
  });
}
