// メール送信トランスポート (Resend HTTP API)。
//
// 依存を増やさないよう fetch で直接叩く。RESEND_API_KEY が未設定なら
// 「送信スキップ」を返す (ローカル / 未設定環境でビルド・cron が壊れないように)。
//
// 必要な env:
//   RESEND_API_KEY   — Resend の API キー (未設定なら送信スキップ)
//   REPORT_FROM_EMAIL — 送信元 (例: "MatchUp <report@your-domain.jp>")。
//                       未設定時は Resend の共有ドメインにフォールバック。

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

const DEFAULT_FROM = 'MatchUp <onboarding@resend.dev>';

export function isEmailConfigured(): boolean {
  return !!process.env.RESEND_API_KEY;
}

export async function sendEmail(input: SendEmailInput): Promise<SendEmailResult> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    return { ok: false, skipped: true, reason: 'RESEND_API_KEY 未設定' };
  }
  if (input.to.length === 0) {
    return { ok: false, skipped: true, reason: '宛先なし' };
  }
  const from = process.env.REPORT_FROM_EMAIL || DEFAULT_FROM;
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
