// 営業時間内の停止通知。
//
// 営業時間 (Player.activeScheduleJson) になっても
//   OFFLINE     … 3 分以上通信がない (電源 OFF / ネットワーク断)
//   NOT_SHOWING … 通信はあるが休止 (黒画面) のまま / 画面が消えている / Player が前面にいない
// の端末を見つけたら、グローバル管理者が指定したメールアドレスに知らせる。
// 判定は players_health (lib/admin-ops/monitoring.ts) の OFFLINE_DURING_HOURS / SCREEN_OFF_DURING_HOURS と同じ。
//
// cron (/api/cron/player-alerts, 5 分おき) から runPlayerDownAlerts() を呼ぶ。
//   - 停止を最初に見つけた時刻を Player.downSince に残し、graceMinutes 続いたら 1 通送る
//   - 同じ停止では 1 回だけ (Player.downAlertSentAt)。正常に戻ったら状態を消し、次の停止でまた送る
//   - 営業時間内に復旧したら「復旧しました」を送る (notifyRecovery)
//   - 停止したまま営業時間が終わったら、何も送らずに状態だけ消す (翌営業日にまだ止まっていればまた送る)
//   - 一度も接続していない端末 (未設置) と、Player.downAlertExcluded の端末 (撤去済みなど) は対象外
//   - 送信に失敗したら downAlertSentAt を立てないので、次の cron でもう一度送る

import type { Player } from '@prisma/client';
import { prisma } from './prisma';
import { deriveStatus, formatLastSeen } from './player-status';
import { isWithinSchedule, parseSchedule } from './schedule';
import { judgePower, parseClientState, POWER_LABEL } from './player-client-state';
import { getSetting, readSetting, writeSetting, PlayerDownAlertSchema } from './app-settings';
import type { PlayerDownAlertSetting } from './app-settings';
import { EMAIL_NOT_CONFIGURED_REASON, isEmailConfigured, sendEmail } from './email';
import { formatJst } from './ad-insertion';
import type { AuthedUser } from './auth';

import { DOWN_KIND_LABEL, type DownKind } from './player-down-alert-shared';
export { DOWN_KIND_LABEL, type DownKind };

type Detection = { shouldBeOn: boolean; kind: DownKind | null; detail: string };

export function detectDown(p: Player, now: Date): Detection {
  const shouldBeOn = isWithinSchedule(parseSchedule(p.activeScheduleJson), now);
  if (!shouldBeOn || !p.lastSeenAt || p.downAlertExcluded) return { shouldBeOn, kind: null, detail: '' };
  const online = deriveStatus(p.lastSeenAt) === 'ONLINE';
  if (!online) {
    return { shouldBeOn, kind: 'OFFLINE', detail: `最終通信 ${formatJst(p.lastSeenAt)} (${formatLastSeen(p.lastSeenAt)})` };
  }
  const power = judgePower({ online, everConnected: true, withinHours: true, state: parseClientState(p.clientStateJson) });
  // SCHEDULED_SLEEP は「営業時間内なのに端末が自分は休止中だと言っている」= 休止のまま
  if (power === 'SCHEDULED_SLEEP' || power === 'SCREEN_OFF' || power === 'BACKGROUND') {
    const label = power === 'SCHEDULED_SLEEP' ? '営業時間内なのに休止 (黒画面) のまま' : POWER_LABEL[power];
    return { shouldBeOn, kind: 'NOT_SHOWING', detail: label };
  }
  return { shouldBeOn, kind: null, detail: '' };
}

type AlertRow = { player: Player; kind: DownKind; detail: string; since: Date };

export type RunResult = {
  enabled: boolean;
  checked: number;
  down: number;
  alerted: number;
  recovered: number;
  skippedReason?: string;
  error?: string;
};

export async function runPlayerDownAlerts(now: Date = new Date()): Promise<RunResult> {
  const setting = await getSetting('alerts.playerDown');
  const players = await prisma.player.findMany({ orderBy: { name: 'asc' } });

  if (!setting.enabled) {
    // 無効中は状態を残さない (有効にした瞬間に昔の停止で一斉に鳴らさないため)
    const cleared = await prisma.player.updateMany({
      where: { OR: [{ downSince: { not: null } }, { downAlertSentAt: { not: null } }] },
      data: { downSince: null, downKind: null, downAlertSentAt: null },
    });
    return { enabled: false, checked: 0, down: 0, alerted: 0, recovered: 0, skippedReason: `無効 (状態クリア ${cleared.count} 台)` };
  }

  const graceMs = setting.graceMinutes * 60 * 1000;
  const toAlert: AlertRow[] = [];
  const recovered: AlertRow[] = [];
  let downCount = 0;

  for (const p of players) {
    const d = detectDown(p, now);
    if (d.kind) {
      downCount++;
      const since = p.downSince ?? now;
      if (!p.downSince || p.downKind !== d.kind) {
        // 種類が変わっても (休止→オフライン等) 停止は続いているので downSince は引き継ぐ
        await prisma.player.update({ where: { id: p.id }, data: { downSince: since, downKind: d.kind } });
      }
      if (!p.downAlertSentAt && now.getTime() - since.getTime() >= graceMs) {
        toAlert.push({ player: p, kind: d.kind, detail: d.detail, since });
      }
    } else if (p.downSince || p.downAlertSentAt) {
      // 除外にした端末は「復旧」ではないので復旧メールは送らない
      if (d.shouldBeOn && !p.downAlertExcluded && p.downAlertSentAt && p.downSince) {
        recovered.push({ player: p, kind: (p.downKind as DownKind) ?? 'OFFLINE', detail: '', since: p.downSince });
      }
      await prisma.player.update({
        where: { id: p.id },
        data: { downSince: null, downKind: null, downAlertSentAt: null },
      });
    }
  }

  const base = { enabled: true, checked: players.length, down: downCount, alerted: 0, recovered: 0 };
  const recoveryToSend = setting.notifyRecovery ? recovered : [];
  if (toAlert.length === 0 && recoveryToSend.length === 0) return base;
  if (setting.emails.length === 0) return { ...base, skippedReason: '通知先メールアドレスが未設定' };
  if (!isEmailConfigured()) return { ...base, skippedReason: `${EMAIL_NOT_CONFIGURED_REASON} (送信スキップ)` };

  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://vesta-web-phi.vercel.app';
  let error: string | undefined;

  if (toAlert.length > 0) {
    const mail = renderDownMail(toAlert, now, siteUrl);
    const r = await sendEmail({ to: setting.emails, ...mail });
    if (r.ok) {
      await prisma.player.updateMany({
        where: { id: { in: toAlert.map((a) => a.player.id) } },
        data: { downAlertSentAt: now },
      });
      base.alerted = toAlert.length;
    } else {
      error = 'skipped' in r && r.skipped ? r.reason : (r as { error: string }).error;
      console.error('[player-down-alert] send failed:', r);
    }
  }
  if (recoveryToSend.length > 0) {
    const mail = renderRecoveryMail(recoveryToSend, now, siteUrl);
    const r = await sendEmail({ to: setting.emails, ...mail });
    if (r.ok) base.recovered = recoveryToSend.length;
    else console.error('[player-down-alert] recovery send failed:', r);
  }
  return error ? { ...base, error } : base;
}

// ── メール本文 ─────────────────────────────────────────────

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function placeLabel(p: Player): string {
  return [p.location, p.area].filter(Boolean).join(' / ');
}

function minutesSince(since: Date, now: Date): number {
  return Math.max(0, Math.round((now.getTime() - since.getTime()) / 60000));
}

export function renderDownMail(rows: AlertRow[], now: Date, siteUrl: string) {
  const subject =
    rows.length === 1
      ? `【停止通知】${rows[0]!.player.name} が営業時間内に${rows[0]!.kind === 'OFFLINE' ? 'オフライン' : '休止中'}です`
      : `【停止通知】営業時間内に止まっている端末が ${rows.length} 台あります`;
  const text = [
    `営業時間内なのに稼働していない端末があります (${formatJst(now)} 時点)。`,
    '',
    ...rows.map((r) =>
      [
        `■ ${r.player.name}${placeLabel(r.player) ? ` (${placeLabel(r.player)})` : ''}`,
        `  状態: ${DOWN_KIND_LABEL[r.kind]} — ${r.detail}`,
        `  検知: ${formatJst(r.since)} から約 ${minutesSince(r.since, now)} 分`,
        `  ${siteUrl}/admin/players/${r.player.id}`,
      ].join('\n'),
    ),
    '',
    'オフラインは電源 OFF とネットワーク断の区別がつきません。現地で電源・回線をご確認ください。',
    '同じ停止についての通知はこの 1 回だけです (復旧したら別途お知らせします)。',
  ].join('\n');
  const html = `<div style="font-family:sans-serif;font-size:14px;line-height:1.6;color:#222">
<p>営業時間内なのに稼働していない端末があります (${esc(formatJst(now))} 時点)。</p>
<table style="border-collapse:collapse;font-size:13px">
<tr style="background:#f5f5f5"><th align="left" style="padding:6px 10px">端末</th><th align="left" style="padding:6px 10px">状態</th><th align="left" style="padding:6px 10px">検知</th></tr>
${rows
  .map(
    (r) => `<tr style="border-top:1px solid #e5e5e5">
<td style="padding:6px 10px"><a href="${esc(siteUrl)}/admin/players/${esc(r.player.id)}">${esc(r.player.name)}</a>${placeLabel(r.player) ? `<br><span style="color:#777">${esc(placeLabel(r.player))}</span>` : ''}</td>
<td style="padding:6px 10px"><b style="color:#b42318">${esc(DOWN_KIND_LABEL[r.kind])}</b><br><span style="color:#777">${esc(r.detail)}</span></td>
<td style="padding:6px 10px">${esc(formatJst(r.since))}<br><span style="color:#777">約 ${minutesSince(r.since, now)} 分</span></td>
</tr>`,
  )
  .join('\n')}
</table>
<p style="color:#777;font-size:12px">オフラインは電源 OFF とネットワーク断の区別がつきません。現地で電源・回線をご確認ください。<br>同じ停止についての通知はこの 1 回だけです (復旧したら別途お知らせします)。</p>
</div>`;
  return { subject, text, html };
}

export function renderRecoveryMail(rows: AlertRow[], now: Date, siteUrl: string) {
  const subject =
    rows.length === 1 ? `【復旧】${rows[0]!.player.name} が復旧しました` : `【復旧】${rows.length} 台の端末が復旧しました`;
  const lines = rows.map(
    (r) => `■ ${r.player.name} — ${formatJst(r.since)} から約 ${minutesSince(r.since, now)} 分停止 (${DOWN_KIND_LABEL[r.kind]})`,
  );
  const text = [`停止通知を送った端末が復旧しました (${formatJst(now)} 時点)。`, '', ...lines, '', `${siteUrl}/admin/players`].join('\n');
  const html = `<div style="font-family:sans-serif;font-size:14px;line-height:1.6;color:#222">
<p>停止通知を送った端末が復旧しました (${esc(formatJst(now))} 時点)。</p>
<ul>${rows
    .map(
      (r) =>
        `<li><a href="${esc(siteUrl)}/admin/players/${esc(r.player.id)}">${esc(r.player.name)}</a> — ${esc(formatJst(r.since))} から約 ${minutesSince(r.since, now)} 分停止 (${esc(DOWN_KIND_LABEL[r.kind])})</li>`,
    )
    .join('')}</ul>
</div>`;
  return { subject, text, html };
}

// ── 設定の読み書き (管理画面 / 管理 API 共通) ─────────────────

export type PlayerDownAlertStatus = PlayerDownAlertSetting & {
  emailConfigured: boolean;
  updatedAt: string | null;
  updatedByEmail: string | null;
  // いま営業時間内なのに止まっている端末 (cron の検知状態。通知済みかどうかも)
  downNow: { id: string; name: string; kind: DownKind; since: string; alertSent: boolean }[];
  // 通知の対象から外している端末
  excluded: { id: string; name: string }[];
};

export async function getPlayerDownAlertStatus(): Promise<PlayerDownAlertStatus> {
  const rec = await readSetting('alerts.playerDown');
  const [down, excluded] = await Promise.all([
    prisma.player.findMany({
      where: { downSince: { not: null } },
      orderBy: { downSince: 'asc' },
      select: { id: true, name: true, downKind: true, downSince: true, downAlertSentAt: true },
    }),
    prisma.player.findMany({
      where: { downAlertExcluded: true },
      orderBy: { name: 'asc' },
      select: { id: true, name: true },
    }),
  ]);
  return {
    ...rec.value,
    emailConfigured: isEmailConfigured(),
    updatedAt: rec.updatedAt?.toISOString() ?? null,
    updatedByEmail: rec.updatedByEmail,
    downNow: down.map((p) => ({
      id: p.id,
      name: p.name,
      kind: (p.downKind as DownKind) ?? 'OFFLINE',
      since: p.downSince!.toISOString(),
      alertSent: p.downAlertSentAt !== null,
    })),
    excluded,
  };
}

// 「a@x.jp, b@y.jp」や改行区切りの入力をアドレス配列にする
export function parseEmailList(raw: string): string[] {
  return [...new Set(raw.split(/[\s,、;]+/).map((s) => s.trim()).filter(Boolean))];
}

// 呼び出し側でグローバル管理者であることを確認してから呼ぶ。不正な値は zod のエラーを投げる
export async function setPlayerDownAlertCore(
  user: AuthedUser,
  input: Partial<PlayerDownAlertSetting>,
): Promise<void> {
  const before = await getSetting('alerts.playerDown');
  const merged = { ...before, ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) };
  const parsed = PlayerDownAlertSchema.safeParse(merged);
  if (!parsed.success) {
    const bad = parsed.error.issues.find((i) => i.path[0] === 'emails');
    throw new Error(bad ? `メールアドレスの形式が正しくありません: ${String((merged.emails as string[])[bad.path[1] as number] ?? '')}` : parsed.error.issues[0]!.message);
  }
  if (parsed.data.enabled && parsed.data.emails.length === 0) {
    throw new Error('有効にするには通知先メールアドレスを 1 件以上指定してください');
  }
  await writeSetting('alerts.playerDown', parsed.data, user);
}

// 端末ごとに通知の対象から外す / 戻す。呼び出し側でグローバル管理者であることを確認してから呼ぶ。
// 外したときは検知状態も消す (戻したときに古い停止で即通知しないため)
export async function setPlayerDownAlertExcludedCore(playerId: string, excluded: boolean): Promise<void> {
  await prisma.player.update({
    where: { id: playerId },
    data: excluded
      ? { downAlertExcluded: true, downSince: null, downKind: null, downAlertSentAt: null }
      : { downAlertExcluded: false },
  });
}

// 設定した宛先にテストメールを送る
export async function sendPlayerDownAlertTest(): Promise<{ ok: boolean; message: string }> {
  const setting = await getSetting('alerts.playerDown');
  if (setting.emails.length === 0) return { ok: false, message: '通知先メールアドレスが未設定です' };
  const r = await sendEmail({
    to: setting.emails,
    subject: '【テスト】端末の停止通知',
    text: 'これは MatchUp の「営業時間内の停止通知」のテストメールです。実際の停止時はこのアドレスに通知が届きます。',
    html: '<p>これは MatchUp の「営業時間内の停止通知」のテストメールです。実際の停止時はこのアドレスに通知が届きます。</p>',
  });
  if (r.ok) return { ok: true, message: `${setting.emails.join(', ')} に送信しました` };
  return { ok: false, message: 'skipped' in r && r.skipped ? r.reason : (r as { error: string }).error };
}
