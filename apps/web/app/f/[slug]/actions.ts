'use server';

import { after } from 'next/server';
import { cookies, headers } from 'next/headers';
import { prisma } from '@/lib/prisma';
import { sendEmail } from '@/lib/email';
import { parseLeadFields, validateLeadSubmission, formatLeadValue, type LeadValues } from '@/lib/lead-form-fields';
import { SCAN_COOKIE, VISITOR_COOKIE, clientIp, hashIp, parseUserAgent, publicOrigin } from '@/lib/lead-qr';

export type LeadSubmitState = {
  attempt: number;
  done?: boolean;
  error?: string;
  errors?: Record<string, string>;
  values?: LeadValues;
};

// 同じ IP からの送信の上限 (1 時間あたり)。いたずら連投よけ
const MAX_PER_IP_PER_HOUR = 5;

export async function submitLeadForm(
  slug: string,
  qrCode: string | null,
  prev: LeadSubmitState,
  formData: FormData,
): Promise<LeadSubmitState> {
  const attempt = prev.attempt + 1;
  const form = await prisma.leadForm.findUnique({ where: { slug } });
  if (!form || !form.isOpen) return { attempt, error: 'このフォームは現在受け付けていません。' };

  // ボット用のおとり欄 (画面には出さない)。埋まっていたら受け付けたふりをして捨てる
  if (String(formData.get('website') ?? '') !== '') return { attempt, done: true };

  const fields = parseLeadFields(form.fieldsJson);
  const { values, errors } = validateLeadSubmission(
    fields,
    (n) => {
      const v = formData.get(n);
      return typeof v === 'string' ? v : null;
    },
    (n) => formData.getAll(n).filter((v): v is string => typeof v === 'string'),
  );
  if (Object.keys(errors).length > 0) {
    return { attempt, errors, values, error: '入力内容をご確認ください。' };
  }

  const h = await headers();
  const ipHash = hashIp(clientIp(h));
  if (ipHash) {
    const since = new Date(Date.now() - 60 * 60 * 1000);
    const recentSubs = await prisma.leadSubmission.count({ where: { ipHash, createdAt: { gte: since } } });
    if (recentSubs >= MAX_PER_IP_PER_HOUR) {
      return { attempt, values, error: '短時間に送信が続いたため受け付けできませんでした。時間をおいてお試しください。' };
    }
  }

  // どの QR / どの読み取りから来たか。cookie の読み取りが同じフォーム宛ての QR のものなら優先し、
  // 無ければ URL の ?q= を使う
  const jar = await cookies();
  let qrId: string | null = null;
  let scanId: string | null = null;
  const scanCookie = jar.get(SCAN_COOKIE)?.value;
  if (scanCookie) {
    const [cQr, cScan] = scanCookie.split('.');
    if (cQr && cScan) {
      const scan = await prisma.leadQrScan.findUnique({
        where: { id: cScan },
        select: { id: true, qrId: true, qr: { select: { formId: true } } },
      });
      if (scan && scan.qrId === cQr && scan.qr.formId === form.id) {
        qrId = scan.qrId;
        scanId = scan.id;
      }
    }
  }
  if (!qrId && qrCode) {
    const qr = await prisma.leadQr.findUnique({ where: { code: qrCode }, select: { id: true, formId: true } });
    if (qr && qr.formId === form.id) qrId = qr.id;
  }

  const device = parseUserAgent(h.get('user-agent') ?? '');
  const visitorCookie = jar.get(VISITOR_COOKIE)?.value;
  const sub = await prisma.leadSubmission.create({
    data: {
      formId: form.id,
      qrId,
      scanId,
      dataJson: values,
      fieldsJson: fields,
      visitorId: visitorCookie ?? null,
      ipHash,
      deviceType: device.deviceType,
      os: device.os,
      browser: device.browser,
    },
    select: { id: true, createdAt: true, qr: { select: { name: true, placement: true } } },
  });

  if (form.notifyEmails.length > 0) {
    const origin = await publicOrigin();
    after(async () => {
      const rows = fields
        .filter((f) => f.type !== 'note')
        .map(
          (f) =>
            `<tr><th align="left" style="padding:4px 12px 4px 0;color:#555;white-space:nowrap;vertical-align:top">${esc(f.label)}</th><td style="padding:4px 0;white-space:pre-wrap">${esc(formatLeadValue(values[f.id]))}</td></tr>`,
        )
        .join('');
      const via = sub.qr ? `${sub.qr.name}${sub.qr.placement ? ` (${sub.qr.placement})` : ''}` : 'QR 以外 (URL 直接)';
      const r = await sendEmail({
        to: form.notifyEmails,
        subject: `【広告主募集】${form.name} に申し込みがありました`,
        html: `<p>「${esc(form.title)}」に新しい申し込みがありました。</p>
<p style="color:#555">流入元: ${esc(via)} / 端末: ${esc(device.os)}・${esc(device.browser)}</p>
<table style="border-collapse:collapse;font-size:14px">${rows}</table>
<p><a href="${origin}/admin/lead-qr/forms/${form.id}#submissions">管理画面で確認する</a></p>`,
      });
      if (!r.ok && !r.skipped) console.error('[lead-qr] notify failed', r.error);
    });
  }

  return { attempt, done: true };
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
