// GET|POST /api/cron/daily-report
//
// dailyReportEnabled = true の グローバル管理者 (ADMIN) 宛てに「今日のレポート」を
// メール送信する。営業終了後の夜 (JST) に 1 日 1 回回す想定。
//
// 認証: Authorization: Bearer <CRON_SECRET> 必須。
// 送信基盤: lib/email.ts (Gmail SMTP / Resend)。未設定なら送信スキップ (200 で返す)。
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { sendEmail, isEmailConfigured, EMAIL_NOT_CONFIGURED_REASON } from '@/lib/email';
import {
  buildDailyReport,
  renderDailyReportHtml,
  renderDailyReportText,
} from '@/lib/daily-report';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function run() {
  const recipients = await prisma.user.findMany({
    where: { role: 'ADMIN', dailyReportEnabled: true },
    select: { email: true },
  });
  if (recipients.length === 0) {
    return { sent: 0, recipients: 0, reason: '受信対象の管理者なし' };
  }
  if (!isEmailConfigured()) {
    return { sent: 0, recipients: recipients.length, reason: `${EMAIL_NOT_CONFIGURED_REASON} (送信スキップ)` };
  }

  const data = await buildDailyReport(new Date());
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://vesta-web-phi.vercel.app';
  const html = renderDailyReportHtml(data, siteUrl);
  const text = renderDailyReportText(data);

  const result = await sendEmail({
    to: recipients.map((r) => r.email),
    subject: `今日のレポート — ${data.dateLabel}`,
    html,
    text,
  });

  if (result.ok) {
    return { sent: recipients.length, recipients: recipients.length, emailId: result.id };
  }
  // 送信失敗はログに残しつつ 200 で返す (cron 側でのリトライ暴走を避ける)
  console.error('[daily-report] send failed:', result);
  return {
    sent: 0,
    recipients: recipients.length,
    error: 'skipped' in result && result.skipped ? result.reason : result.error,
  };
}

export async function POST(request: Request) {
  const auth = request.headers.get('authorization');
  const expected = process.env.CRON_SECRET;
  if (!expected || auth !== `Bearer ${expected}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  return NextResponse.json({ ok: true, ...(await run()) });
}

export async function GET(request: Request) {
  const auth = request.headers.get('authorization');
  const expected = process.env.CRON_SECRET;
  if (!expected || auth !== `Bearer ${expected}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  return NextResponse.json({ ok: true, ...(await run()) });
}
