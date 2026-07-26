// 「今日のレポート」データ集計 + メール HTML 生成。
//
// グローバル管理者向けの日次サマリ。cron (api/cron/daily-report) から呼ばれ、
// dailyReportEnabled = true の ADMIN 宛てに送信される。
//
// レポート範囲は JST の 1 日 (00:00〜翌 00:00)。cron は営業終了後 (夜) に回す想定なので
// デフォルトでは「実行時点の JST 当日」を集計する。
import { prisma } from './prisma';
import { deriveStatus } from './player-status';
import { describePlaylistChange } from './playlist-audit';

export type DailyReportData = {
  dateLabel: string; // "2026年7月26日 (日)"
  players: {
    total: number;
    onlineNow: number;
    activeToday: number; // その日に1回でも再生した端末
    withErrors: { name: string; error: string }[];
  };
  plays: { count: number; seconds: number };
  topAds: { title: string; count: number }[];
  newAssets: { title: string; mediaType: string; by: string }[];
  playlistChanges: {
    at: string; // HH:MM
    by: string;
    summary: string;
    isStore: boolean;
  }[];
  perPlayer: { name: string; plays: number; online: boolean }[];
};

// 参照時刻から JST 当日の [start, end) を UTC の Date で返す。
export function jstDayRange(ref: Date): { start: Date; end: Date; label: string } {
  const jst = new Date(ref.getTime() + 9 * 60 * 60 * 1000);
  const y = jst.getUTCFullYear();
  const m = jst.getUTCMonth();
  const d = jst.getUTCDate();
  // JST 00:00 の UTC instant = その日の 00:00 (JST) - 9h
  const start = new Date(Date.UTC(y, m, d, 0, 0, 0) - 9 * 60 * 60 * 1000);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  const days = ['日', '月', '火', '水', '木', '金', '土'];
  const label = `${y}年${m + 1}月${d}日 (${days[jst.getUTCDay()]})`;
  return { start, end, label };
}

export async function buildDailyReport(ref: Date = new Date()): Promise<DailyReportData> {
  const { start, end, label } = jstDayRange(ref);

  const [players, playLogs, newAds, changes] = await Promise.all([
    prisma.player.findMany({
      select: { id: true, name: true, location: true, lastSeenAt: true, lastError: true },
    }),
    prisma.playLog.findMany({
      where: { playedAt: { gte: start, lt: end } },
      select: { playerId: true, adId: true, durationSec: true },
    }),
    prisma.ad.findMany({
      where: { createdAt: { gte: start, lt: end } },
      select: {
        title: true,
        mediaType: true,
        createdBy: { select: { email: true } },
      },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.auditLog.findMany({
      where: { action: 'PLAYLIST_ITEM_CHANGED', occurredAt: { gte: start, lt: end } },
      orderBy: { occurredAt: 'asc' },
      select: { occurredAt: true, userId: true, userEmail: true, metaJson: true },
    }),
  ]);

  const nameById = new Map(players.map((p) => [p.id, p.location || p.name]));

  // 端末別再生数
  const playsByPlayer = new Map<string, number>();
  const playsByAd = new Map<string, number>();
  let totalSeconds = 0;
  for (const log of playLogs) {
    playsByPlayer.set(log.playerId, (playsByPlayer.get(log.playerId) ?? 0) + 1);
    playsByAd.set(log.adId, (playsByAd.get(log.adId) ?? 0) + 1);
    totalSeconds += log.durationSec;
  }

  // TOP 広告
  const topAdIds = [...playsByAd.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  const topAdRows =
    topAdIds.length > 0
      ? await prisma.ad.findMany({
          where: { id: { in: topAdIds.map(([id]) => id) } },
          select: { id: true, title: true },
        })
      : [];
  const adTitleById = new Map(topAdRows.map((a) => [a.id, a.title]));
  const topAds = topAdIds.map(([id, count]) => ({
    title: adTitleById.get(id) ?? '(削除済み)',
    count,
  }));

  // どのユーザーが店舗管理者 (EDITOR) かを判定するためのロール解決
  const userIds = [...new Set(changes.map((c) => c.userId).filter((v): v is string => !!v))];
  const roleById = new Map<string, string>();
  if (userIds.length > 0) {
    const users = await prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, role: true },
    });
    for (const u of users) roleById.set(u.id, u.role);
  }

  const playlistChanges = changes.map((c) => {
    const jst = new Date(c.occurredAt.getTime() + 9 * 60 * 60 * 1000);
    const meta = (c.metaJson ?? {}) as Record<string, unknown>;
    return {
      at: `${String(jst.getUTCHours()).padStart(2, '0')}:${String(jst.getUTCMinutes()).padStart(2, '0')}`,
      by: c.userEmail ?? 'システム',
      summary: describePlaylistChange({
        op: meta.op as string | undefined,
        adTitle: meta.adTitle as string | undefined,
        playlistName: meta.playlistName as string | undefined,
        deviceNames: meta.deviceNames as string[] | undefined,
      }),
      isStore: c.userId ? roleById.get(c.userId) === 'EDITOR' : false,
    };
  });

  const withErrors = players
    .filter((p) => p.lastError)
    .map((p) => ({ name: p.location || p.name, error: p.lastError! }));

  const perPlayer = players
    .map((p) => ({
      name: p.location || p.name,
      plays: playsByPlayer.get(p.id) ?? 0,
      online: deriveStatus(p.lastSeenAt) === 'ONLINE',
    }))
    .sort((a, b) => b.plays - a.plays);

  return {
    dateLabel: label,
    players: {
      total: players.length,
      onlineNow: players.filter((p) => deriveStatus(p.lastSeenAt) === 'ONLINE').length,
      activeToday: playsByPlayer.size,
      withErrors,
    },
    plays: { count: playLogs.length, seconds: totalSeconds },
    topAds,
    newAssets: newAds.map((a) => ({
      title: a.title,
      mediaType: a.mediaType,
      by: a.createdBy?.email ?? '不明',
    })),
    playlistChanges,
    perPlayer,
  };
}

// ── メール HTML ──────────────────────────────────────────────────
function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

function fmtDuration(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h > 0) return `${h}時間${m}分`;
  return `${m}分`;
}

export function renderDailyReportHtml(data: DailyReportData, siteUrl: string): string {
  const card = (title: string, body: string) => `
    <div style="border:1px solid #e5e5e5;border-radius:8px;padding:16px;margin:0 0 16px">
      <div style="font-size:14px;font-weight:600;color:#111;margin:0 0 10px">${esc(title)}</div>
      ${body}
    </div>`;

  const stat = (label: string, value: string) => `
    <td style="padding:8px 12px;background:#fafafa;border-radius:6px;text-align:center">
      <div style="font-size:22px;font-weight:700;color:#111">${esc(value)}</div>
      <div style="font-size:11px;color:#666;margin-top:2px">${esc(label)}</div>
    </td>`;

  const statsRow = `
    <table style="width:100%;border-collapse:separate;border-spacing:6px 0"><tr>
      ${stat('稼働端末', `${data.players.activeToday} / ${data.players.total}`)}
      ${stat('現在オンライン', `${data.players.onlineNow}`)}
      ${stat('再生回数', data.plays.count.toLocaleString('ja-JP'))}
      ${stat('再生時間', fmtDuration(data.plays.seconds))}
    </tr></table>`;

  const newAssetsBody =
    data.newAssets.length === 0
      ? '<div style="font-size:13px;color:#888">追加なし</div>'
      : `<ul style="margin:0;padding-left:18px;font-size:13px;color:#333">${data.newAssets
          .map(
            (a) =>
              `<li style="margin:2px 0">${a.mediaType === 'VIDEO' ? '🎬' : '🖼️'} ${esc(a.title)} <span style="color:#999">— ${esc(a.by)}</span></li>`,
          )
          .join('')}</ul>`;

  const changesBody =
    data.playlistChanges.length === 0
      ? '<div style="font-size:13px;color:#888">変更なし</div>'
      : `<ul style="margin:0;padding-left:18px;font-size:13px;color:#333">${data.playlistChanges
          .map(
            (c) =>
              `<li style="margin:2px 0"><span style="color:#999">${esc(c.at)}</span> ${c.isStore ? '<span style="background:#fef3c7;color:#92400e;font-size:10px;padding:1px 5px;border-radius:4px;margin-right:4px">店舗</span>' : ''}${esc(c.summary)} <span style="color:#999">(${esc(c.by)})</span></li>`,
          )
          .join('')}</ul>`;

  const topAdsBody =
    data.topAds.length === 0
      ? '<div style="font-size:13px;color:#888">再生ログなし</div>'
      : `<ol style="margin:0;padding-left:18px;font-size:13px;color:#333">${data.topAds
          .map((a) => `<li style="margin:2px 0">${esc(a.title)} <span style="color:#999">— ${a.count.toLocaleString('ja-JP')} 回</span></li>`)
          .join('')}</ol>`;

  const errorsBody =
    data.players.withErrors.length === 0
      ? '<div style="font-size:13px;color:#16a34a">エラー報告なし ✓</div>'
      : `<ul style="margin:0;padding-left:18px;font-size:13px;color:#b91c1c">${data.players.withErrors
          .map((e) => `<li style="margin:2px 0"><b>${esc(e.name)}</b>: ${esc(e.error)}</li>`)
          .join('')}</ul>`;

  const perPlayerBody = `
    <table style="width:100%;border-collapse:collapse;font-size:13px">
      <tr style="color:#666;text-align:left"><th style="padding:4px 0;font-weight:500">端末</th><th style="padding:4px 0;font-weight:500;text-align:right">再生</th><th style="padding:4px 0;font-weight:500;text-align:right">状態</th></tr>
      ${data.perPlayer
        .map(
          (p) =>
            `<tr style="border-top:1px solid #f0f0f0"><td style="padding:5px 0">${esc(p.name)}</td><td style="padding:5px 0;text-align:right">${p.plays.toLocaleString('ja-JP')}</td><td style="padding:5px 0;text-align:right">${p.online ? '<span style="color:#16a34a">●</span>' : '<span style="color:#bbb">○</span>'}</td></tr>`,
        )
        .join('')}
    </table>`;

  return `<!doctype html>
<html><body style="margin:0;background:#f5f5f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif">
  <div style="max-width:600px;margin:0 auto;padding:24px 16px">
    <div style="margin:0 0 20px">
      <div style="font-size:20px;font-weight:700;color:#111">今日のレポート</div>
      <div style="font-size:13px;color:#666;margin-top:2px">${esc(data.dateLabel)}</div>
    </div>
    ${card('サマリ', statsRow)}
    ${card('追加されたアセット', newAssetsBody)}
    ${card('プレイリストの更新', changesBody)}
    ${card('よく再生された広告', topAdsBody)}
    ${card('端末エラー', errorsBody)}
    ${card('端末別の再生状況', perPlayerBody)}
    <div style="text-align:center;margin:20px 0 0">
      <a href="${esc(siteUrl)}/admin" style="display:inline-block;background:#dc2626;color:#fff;text-decoration:none;font-size:14px;font-weight:600;padding:10px 20px;border-radius:8px">ダッシュボードを開く</a>
    </div>
    <div style="text-align:center;font-size:11px;color:#999;margin:16px 0 0">
      このメールは MatchUp の日次レポート設定を ON にしている管理者に送信されています。
    </div>
  </div>
</body></html>`;
}

export function renderDailyReportText(data: DailyReportData): string {
  const lines: string[] = [];
  lines.push(`今日のレポート — ${data.dateLabel}`, '');
  lines.push(
    `稼働端末: ${data.players.activeToday}/${data.players.total} · オンライン ${data.players.onlineNow} · 再生 ${data.plays.count}回 (${fmtDuration(data.plays.seconds)})`,
    '',
  );
  lines.push('■ 追加されたアセット');
  lines.push(
    data.newAssets.length === 0
      ? '  追加なし'
      : data.newAssets.map((a) => `  - ${a.title} (${a.by})`).join('\n'),
  );
  lines.push('', '■ プレイリストの更新');
  lines.push(
    data.playlistChanges.length === 0
      ? '  変更なし'
      : data.playlistChanges
          .map((c) => `  - ${c.at} ${c.isStore ? '[店舗] ' : ''}${c.summary} (${c.by})`)
          .join('\n'),
  );
  lines.push('', '■ 端末エラー');
  lines.push(
    data.players.withErrors.length === 0
      ? '  なし'
      : data.players.withErrors.map((e) => `  - ${e.name}: ${e.error}`).join('\n'),
  );
  return lines.join('\n');
}
