// 広告主募集の QR と申し込みフォーム (サーバ側)。
//
// 流れ:
//   サイネージの QR → /q/<code> (app/q/[code]/route.ts)
//     → LeadQrScan を記録 (端末種別 / OS / ブラウザ / 匿名訪問者 ID / IP ハッシュ)
//     → フォーム /f/<slug>?q=<code> か外部 URL へリダイレクト
//   /f/<slug> で送信 → LeadSubmission (どの QR・どの読み取りから来たかを紐付け)
//
// 読み取り数・ユニーク数・申し込み数がそのままサイネージ広告の実績になる。
// 項目定義と入力チェックは lib/lead-form-fields.ts (クライアントとも共用)。

import { createHash, randomBytes } from 'node:crypto';
import { headers } from 'next/headers';
import { prisma } from './prisma';

export const VISITOR_COOKIE = 'mu_vid';
export const SCAN_COOKIE = 'mu_lscan';

// ─── コード / slug ───────────────────────────────────────────

// 紛らわしい文字 (0/O, 1/l/I) を除いた英数字
const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

export function randomCode(len = 6): string {
  const bytes = randomBytes(len);
  let s = '';
  for (let i = 0; i < len; i++) s += CODE_ALPHABET[bytes[i]! % CODE_ALPHABET.length];
  return s;
}

export async function generateUniqueQrCode(): Promise<string> {
  for (let i = 0; i < 10; i++) {
    const code = randomCode(6);
    const hit = await prisma.leadQr.findUnique({ where: { code }, select: { id: true } });
    if (!hit) return code;
  }
  return randomCode(10);
}

export const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/;
export const CODE_RE = /^[a-z0-9-]{3,32}$/;

export function newVisitorId(): string {
  return randomBytes(12).toString('base64url');
}

// ─── URL ────────────────────────────────────────────────────

// QR に焼く URL の起点。印刷物・画像に焼くのでプレビューデプロイの URL にならないよう
// NEXT_PUBLIC_SITE_URL を優先し、無いときだけ今のリクエストのホストを使う。
export async function publicOrigin(): Promise<string> {
  const env = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (env) return env.replace(/\/+$/, '');
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost:3001';
  const proto = h.get('x-forwarded-proto') ?? (host.startsWith('localhost') ? 'http' : 'https');
  return `${proto}://${host}`;
}

export function qrShortPath(code: string): string {
  return `/q/${code}`;
}
export function formPath(slug: string): string {
  return `/f/${slug}`;
}

export function isSafeExternalUrl(u: string): boolean {
  try {
    const url = new URL(u);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

// ─── User-Agent ─────────────────────────────────────────────

export type DeviceInfo = {
  deviceType: 'MOBILE' | 'TABLET' | 'DESKTOP' | 'BOT' | 'UNKNOWN';
  os: string;
  browser: string;
  isBot: boolean;
};

// リンクプレビュー (LINE / Slack / X など) やクローラ。QR を読んだ人ではないので集計から除く。
const BOT_RE =
  /bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|quora link|whatsapp|skypeuripreview|bitlybot|vkshare|w3c_validator|headless|lighthouse|curl\/|wget\/|python-requests|go-http-client|node-fetch|axios/i;

export function parseUserAgent(ua: string): DeviceInfo {
  if (!ua) return { deviceType: 'UNKNOWN', os: '不明', browser: '不明', isBot: false };
  // LINE のアプリ内ブラウザは "Line/" を含む (bot 判定の前に拾う: "LINE" 自体は bot ではない)
  if (BOT_RE.test(ua) && !/ Line\//.test(ua)) {
    return { deviceType: 'BOT', os: 'Bot', browser: 'Bot', isBot: true };
  }

  let os = 'その他';
  if (/iPhone|iPod/.test(ua)) os = 'iOS';
  else if (/iPad/.test(ua)) os = 'iPadOS';
  else if (/Android/.test(ua)) os = 'Android';
  else if (/Windows/.test(ua)) os = 'Windows';
  else if (/Macintosh|Mac OS X/.test(ua)) os = 'macOS';
  else if (/CrOS/.test(ua)) os = 'ChromeOS';
  else if (/Linux/.test(ua)) os = 'Linux';

  let deviceType: DeviceInfo['deviceType'] = 'DESKTOP';
  if (/iPad|Tablet/.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua))) deviceType = 'TABLET';
  else if (/Mobi|iPhone|iPod|Android/.test(ua)) deviceType = 'MOBILE';

  let browser = 'その他';
  if (/ Line\//.test(ua)) browser = 'LINE';
  else if (/Instagram/.test(ua)) browser = 'Instagram';
  else if (/FBAN|FBAV/.test(ua)) browser = 'Facebook';
  else if (/YJApp|Yahoo/.test(ua)) browser = 'Yahoo!';
  else if (/EdgA?\//.test(ua)) browser = 'Edge';
  else if (/SamsungBrowser/.test(ua)) browser = 'Samsung Internet';
  else if (/CriOS|Chrome\//.test(ua)) browser = 'Chrome';
  else if (/FxiOS|Firefox\//.test(ua)) browser = 'Firefox';
  else if (/Safari\//.test(ua)) browser = 'Safari';

  return { deviceType, os, browser, isBot: false };
}

export const DEVICE_TYPE_LABEL: Record<string, string> = {
  MOBILE: 'スマートフォン',
  TABLET: 'タブレット',
  DESKTOP: 'PC',
  BOT: 'Bot',
  UNKNOWN: '不明',
};

// IP は生で持たない。同一人物の連打を見分ける程度に使う。
export function hashIp(ip: string | null): string | null {
  if (!ip) return null;
  const salt = process.env.LEAD_IP_SALT ?? process.env.CRON_SECRET ?? 'matchup-lead';
  return createHash('sha256').update(`${salt}:${ip}`).digest('hex').slice(0, 32);
}

export function clientIp(h: Headers): string | null {
  const xff = h.get('x-forwarded-for');
  if (xff) return xff.split(',')[0]!.trim() || null;
  return h.get('x-real-ip');
}

// ─── 集計 ───────────────────────────────────────────────────

export type LeadStatsRange = { from: Date; to: Date };

export type LeadCount = { label: string; count: number };

export type LeadDailyPoint = { date: string; scans: number; unique: number; submissions: number };

export type LeadQrRow = {
  qrId: string;
  name: string;
  code: string;
  placement: string;
  playerName: string | null;
  scans: number;
  unique: number;
  submissions: number;
};

export type LeadStats = {
  totals: { scans: number; unique: number; submissions: number; bots: number; cvr: number | null };
  daily: LeadDailyPoint[];
  hourly: { hourLabel: string; scans: number }[];
  byDevice: LeadCount[];
  byOs: LeadCount[];
  byBrowser: LeadCount[];
  byQr: LeadQrRow[];
};

const JST_MS = 9 * 60 * 60 * 1000;

export function jstDateKey(d: Date): string {
  return new Date(d.getTime() + JST_MS).toISOString().slice(0, 10);
}

// 直近 n 日 (今日を含む、JST 0:00 区切り)
export function lastNDaysRange(n: number, now = new Date()): LeadStatsRange {
  const todayKey = jstDateKey(now);
  const startOfToday = new Date(`${todayKey}T00:00:00+09:00`);
  return { from: new Date(startOfToday.getTime() - (n - 1) * 86_400_000), to: now };
}

function countBy<T>(rows: T[], key: (r: T) => string, labels?: Record<string, string>): LeadCount[] {
  const m = new Map<string, number>();
  for (const r of rows) m.set(key(r), (m.get(key(r)) ?? 0) + 1);
  return [...m.entries()]
    .map(([k, count]) => ({ label: labels?.[k] ?? k, count }))
    .sort((a, b) => b.count - a.count);
}

// qrIds を渡せばその QR だけ、formId を渡せばそのフォーム宛ての QR と申し込みだけを集計する。
export async function getLeadStats(opts: {
  range: LeadStatsRange;
  qrIds?: string[];
  formId?: string;
}): Promise<LeadStats> {
  const { range } = opts;
  const qrWhere = {
    ...(opts.qrIds ? { id: { in: opts.qrIds } } : {}),
    ...(opts.formId ? { formId: opts.formId } : {}),
  };
  const qrs = await prisma.leadQr.findMany({
    where: qrWhere,
    select: { id: true, name: true, code: true, placement: true, player: { select: { name: true } } },
    orderBy: { createdAt: 'asc' },
  });
  const qrIdList = qrs.map((q) => q.id);

  const [scans, submissions] = await Promise.all([
    prisma.leadQrScan.findMany({
      where: { qrId: { in: qrIdList }, scannedAt: { gte: range.from, lte: range.to } },
      select: { qrId: true, scannedAt: true, visitorId: true, deviceType: true, os: true, browser: true, isBot: true },
    }),
    prisma.leadSubmission.findMany({
      where: {
        createdAt: { gte: range.from, lte: range.to },
        ...(opts.formId
          ? { formId: opts.formId }
          : opts.qrIds
            ? { qrId: { in: qrIdList } }
            : {}),
      },
      select: { qrId: true, createdAt: true },
    }),
  ]);

  const human = scans.filter((s) => !s.isBot);
  const unique = new Set(human.map((s) => s.visitorId)).size;

  // 日別 (範囲の全日を 0 埋め)
  const daily = new Map<string, { scans: number; visitors: Set<string>; submissions: number }>();
  for (let t = range.from.getTime(); t <= range.to.getTime(); t += 86_400_000) {
    daily.set(jstDateKey(new Date(t)), { scans: 0, visitors: new Set(), submissions: 0 });
  }
  daily.set(jstDateKey(range.to), daily.get(jstDateKey(range.to)) ?? { scans: 0, visitors: new Set(), submissions: 0 });
  for (const s of human) {
    const d = daily.get(jstDateKey(s.scannedAt));
    if (!d) continue;
    d.scans++;
    d.visitors.add(s.visitorId);
  }
  for (const s of submissions) {
    const d = daily.get(jstDateKey(s.createdAt));
    if (d) d.submissions++;
  }

  const hourly = Array.from({ length: 24 }, (_, h) => ({ hourLabel: `${h}時`, scans: 0 }));
  for (const s of human) hourly[new Date(s.scannedAt.getTime() + JST_MS).getUTCHours()]!.scans++;

  const perQr = new Map<string, { scans: number; visitors: Set<string>; submissions: number }>();
  for (const q of qrs) perQr.set(q.id, { scans: 0, visitors: new Set(), submissions: 0 });
  for (const s of human) {
    const p = perQr.get(s.qrId)!;
    p.scans++;
    p.visitors.add(s.visitorId);
  }
  for (const s of submissions) if (s.qrId && perQr.has(s.qrId)) perQr.get(s.qrId)!.submissions++;

  return {
    totals: {
      scans: human.length,
      unique,
      submissions: submissions.length,
      bots: scans.length - human.length,
      cvr: unique > 0 ? submissions.filter((s) => s.qrId).length / unique : null,
    },
    daily: [...daily.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, d]) => ({ date: date.slice(5), scans: d.scans, unique: d.visitors.size, submissions: d.submissions })),
    hourly,
    byDevice: countBy(human, (s) => s.deviceType, DEVICE_TYPE_LABEL),
    byOs: countBy(human, (s) => s.os),
    byBrowser: countBy(human, (s) => s.browser),
    byQr: qrs.map((q) => {
      const p = perQr.get(q.id)!;
      return {
        qrId: q.id,
        name: q.name,
        code: q.code,
        placement: q.placement,
        playerName: q.player?.name ?? null,
        scans: p.scans,
        unique: p.visitors.size,
        submissions: p.submissions,
      };
    }),
  };
}

export const SUBMISSION_STATUS_LABEL = {
  NEW: '未対応',
  CONTACTED: '連絡済み',
  WON: '成約',
  LOST: '見送り',
} as const;
