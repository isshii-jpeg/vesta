// メール送信トランスポート。
//
// 次の順で使える方を使う:
//   1. Gmail SMTP — GMAIL_USER と GMAIL_APP_PASSWORD があるとき。
//      独自ドメインなしで任意の宛先に送れる (Gmail の送信上限: 1 日 500 通程度)。
//   2. Resend HTTP API — RESEND_API_KEY があるとき。
//      送信元ドメインを Resend で認証していないと、登録アドレス宛てにしか届かない。
// どちらも未設定なら「送信スキップ」を返す (ローカル / 未設定環境でビルド・cron が壊れないように)。
//
// 必要な env:
//   GMAIL_USER         — 送信に使う Gmail アドレス (例: someone@gmail.com)
//   GMAIL_APP_PASSWORD — その Google アカウントのアプリパスワード (16 桁)
//   RESEND_API_KEY     — Resend の API キー (Gmail を使わない場合)
//   REPORT_FROM_EMAIL  — 送信元の表示 (例: "MatchUp <report@your-domain.jp>")。
//                        Gmail 利用時は未設定なら "MatchUp <GMAIL_USER>"。
//                        Resend 利用時は未設定なら Resend の共有ドメイン。

import nodemailer from 'nodemailer';

export type SendEmailInput = {
  to: string[];
  subject: string;
  html: string;
  text?: string;
};

export type SendEmailResult =
  | { ok: true; id: string }
  | { ok: false; skipped: true; reason: string }
  | { ok: false; skipped: false; error: string };

const RESEND_DEFAULT_FROM = 'MatchUp <onboarding@resend.dev>';

// 画面やログに出す「未設定」の説明
export const EMAIL_NOT_CONFIGURED_REASON = 'メール送信 (GMAIL_USER / GMAIL_APP_PASSWORD または RESEND_API_KEY) が未設定';

function gmailCredentials(): { user: string; pass: string } | null {
  const user = process.env.GMAIL_USER?.trim();
  // アプリパスワードは「abcd efgh ijkl mnop」と空白入りで表示されるので空白を除く
  const pass = process.env.GMAIL_APP_PASSWORD?.replace(/\s+/g, '');
  return user && pass ? { user, pass } : null;
}

export function isEmailConfigured(): boolean {
  return !!gmailCredentials() || !!process.env.RESEND_API_KEY;
}

export async function sendEmail(input: SendEmailInput): Promise<SendEmailResult> {
  if (input.to.length === 0) {
    return { ok: false, skipped: true, reason: '宛先なし' };
  }
  const gmail = gmailCredentials();
  if (gmail) return sendViaGmail(gmail, input);
  const apiKey = process.env.RESEND_API_KEY;
  if (apiKey) return sendViaResend(apiKey, input);
  return { ok: false, skipped: true, reason: EMAIL_NOT_CONFIGURED_REASON };
}

async function sendViaGmail(cred: { user: string; pass: string }, input: SendEmailInput): Promise<SendEmailResult> {
  // Gmail は認証したアカウント以外の From を書き換えるので、表示名だけ変えられるようにする
  const from = process.env.REPORT_FROM_EMAIL || `MatchUp <${cred.user}>`;
  try {
    const transport = nodemailer.createTransport({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      auth: cred,
    });
    const info = await transport.sendMail({
      from,
      to: input.to,
      subject: input.subject,
      html: input.html,
      ...(input.text ? { text: input.text } : {}),
    });
    return { ok: true, id: info.messageId ?? 'unknown' };
  } catch (e) {
    return { ok: false, skipped: false, error: `Gmail SMTP: ${e instanceof Error ? e.message : String(e)}` };
  }
}

async function sendViaResend(apiKey: string, input: SendEmailInput): Promise<SendEmailResult> {
  const from = process.env.REPORT_FROM_EMAIL || RESEND_DEFAULT_FROM;
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: input.to,
        subject: input.subject,
        html: input.html,
        ...(input.text ? { text: input.text } : {}),
      }),
    });
    if (!res.ok) {
      const body = await res.text();
      return { ok: false, skipped: false, error: `Resend ${res.status}: ${body.slice(0, 300)}` };
    }
    const json = (await res.json()) as { id?: string };
    return { ok: true, id: json.id ?? 'unknown' };
  } catch (e) {
    return { ok: false, skipped: false, error: e instanceof Error ? e.message : String(e) };
  }
}
