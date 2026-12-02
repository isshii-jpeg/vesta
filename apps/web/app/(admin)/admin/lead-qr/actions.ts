'use server';

// 広告主募集 QR / 申し込みフォームの管理操作 (グローバル管理者のみ)。

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireGlobalAdmin } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { audit } from '@/lib/audit';
import { defaultLeadFields, leadFieldsSchema, OPTION_TYPES } from '@/lib/lead-form-fields';
import { CODE_RE, SLUG_RE, generateUniqueQrCode, isSafeExternalUrl, randomCode } from '@/lib/lead-qr';
import type { LeadSubmissionStatus } from '@prisma/client';

// /f/closed は固定ページなので slug に使わせない
const RESERVED_SLUGS = new Set(['closed']);

export type ActionState = { ok?: boolean; error?: string };

// ─── フォーム ────────────────────────────────────────────────

export async function createLeadForm(formData: FormData) {
  const user = await requireGlobalAdmin();
  const name = String(formData.get('name') ?? '').trim() || '広告主募集フォーム';
  let slug = `ad-${randomCode(5)}`;
  while (await prisma.leadForm.findUnique({ where: { slug }, select: { id: true } })) slug = `ad-${randomCode(5)}`;
  const form = await prisma.leadForm.create({
    data: {
      slug,
      name: name.slice(0, 80),
      title: 'サイネージ広告のお申し込み',
      description: 'テニス施設のサイネージに、あなたのお店の広告を掲載しませんか。\n以下をご入力いただければ、担当者からご連絡します。',
      fieldsJson: defaultLeadFields(),
      notifyEmails: [user.email],
      createdById: user.id,
    },
  });
  await audit({ user, action: 'LEAD_QR_CHANGED', targetKind: 'leadForm', targetId: form.id, meta: { op: 'form_create', name } });
  redirect(`/admin/lead-qr/forms/${form.id}`);
}

export async function saveLeadForm(formId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await requireGlobalAdmin();
  const before = await prisma.leadForm.findUnique({ where: { id: formId } });
  if (!before) return { error: 'フォームが見つかりません' };

  const name = String(formData.get('name') ?? '').trim();
  const slug = String(formData.get('slug') ?? '').trim().toLowerCase();
  const title = String(formData.get('title') ?? '').trim();
  const description = String(formData.get('description') ?? '').trim();
  const submitLabel = String(formData.get('submitLabel') ?? '').trim() || '送信する';
  const thanksMessage = String(formData.get('thanksMessage') ?? '').trim();
  const isOpen = formData.get('isOpen') === 'on';
  const notifyEmails = String(formData.get('notifyEmails') ?? '')
    .split(/[\s,、]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (!name || name.length > 80) return { error: '管理用の名前を 1〜80 文字で入力してください' };
  if (!title || title.length > 120) return { error: 'フォームの見出しを 1〜120 文字で入力してください' };
  if (description.length > 2000) return { error: '説明文は 2000 文字までです' };
  if (thanksMessage.length > 1000) return { error: '送信後のメッセージは 1000 文字までです' };
  if (submitLabel.length > 30) return { error: '送信ボタンの文字は 30 文字までです' };
  if (!SLUG_RE.test(slug) || RESERVED_SLUGS.has(slug)) {
    return { error: 'URL は英小文字・数字・ハイフンの 3〜50 文字にしてください' };
  }
  const bad = notifyEmails.find((e) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
  if (bad) return { error: `通知先のメールアドレスが正しくありません: ${bad}` };
  if (notifyEmails.length > 10) return { error: '通知先は 10 件までです' };

  let rawFields: unknown;
  try {
    rawFields = JSON.parse(String(formData.get('fieldsJson') ?? '[]'));
  } catch {
    return { error: '項目の形式が正しくありません' };
  }
  const parsed = leadFieldsSchema.safeParse(rawFields);
  if (!parsed.success) return { error: '項目の内容が正しくありません (長すぎる文字や重複がないか確認してください)' };
  const fields = parsed.data.map((f) => ({
    ...f,
    label: f.label.trim(),
    options: OPTION_TYPES.includes(f.type) ? [...new Set(f.options.map((o) => o.trim()).filter(Boolean))] : [],
  }));
  if (new Set(fields.map((f) => f.id)).size !== fields.length) return { error: '項目 ID が重複しています' };
  for (const f of fields) {
    if (f.type !== 'note' && !f.label) return { error: '項目名が空の項目があります' };
    if (OPTION_TYPES.includes(f.type) && f.options.length === 0) {
      return { error: `「${f.label}」に選択肢を 1 つ以上入れてください` };
    }
  }
  if (!fields.some((f) => f.type !== 'note')) return { error: '入力項目を 1 つ以上入れてください' };

  if (slug !== before.slug) {
    const dup = await prisma.leadForm.findUnique({ where: { slug }, select: { id: true } });
    if (dup) return { error: 'その URL は他のフォームで使われています' };
  }

  await prisma.leadForm.update({
    where: { id: formId },
    data: { name, slug, title, description, submitLabel, thanksMessage, isOpen, notifyEmails, fieldsJson: fields },
  });
  await audit({
    user,
    action: 'LEAD_QR_CHANGED',
    targetKind: 'leadForm',
    targetId: formId,
    meta: { op: 'form_update', slugBefore: before.slug, slug, isOpen, fieldCount: fields.length },
  });
  revalidatePath('/admin/lead-qr');
  revalidatePath(`/admin/lead-qr/forms/${formId}`);
  return { ok: true };
}

export async function deleteLeadForm(formId: string) {
  const user = await requireGlobalAdmin();
  const form = await prisma.leadForm.findUnique({
    where: { id: formId },
    select: { name: true, _count: { select: { submissions: true } } },
  });
  if (!form) redirect('/admin/lead-qr');
  // 申し込みが入ったフォームは実績なので消させない (受付を止めるだけにしてもらう)
  if (form._count.submissions > 0) redirect(`/admin/lead-qr/forms/${formId}?error=has_submissions`);
  await prisma.leadForm.delete({ where: { id: formId } });
  await audit({ user, action: 'LEAD_QR_CHANGED', targetKind: 'leadForm', targetId: formId, meta: { op: 'form_delete', name: form.name } });
  revalidatePath('/admin/lead-qr');
  redirect('/admin/lead-qr');
}

// ─── QR ─────────────────────────────────────────────────────

type QrInput = {
  name: string;
  placement: string;
  code: string;
  formId: string | null;
  targetUrl: string | null;
  playerId: string | null;
  isActive: boolean;
};

async function readQrInput(formData: FormData): Promise<QrInput | { error: string }> {
  const name = String(formData.get('name') ?? '').trim();
  const placement = String(formData.get('placement') ?? '').trim();
  const code = String(formData.get('code') ?? '').trim().toLowerCase();
  const dest = String(formData.get('dest') ?? '');
  const playerId = String(formData.get('playerId') ?? '') || null;
  const isActive = formData.get('isActive') === 'on';

  if (!name || name.length > 80) return { error: 'QR の名前を 1〜80 文字で入力してください' };
  if (placement.length > 120) return { error: '掲出先は 120 文字までです' };
  if (code && !CODE_RE.test(code)) return { error: 'コードは英小文字・数字・ハイフンの 3〜32 文字にしてください' };

  let formId: string | null = null;
  let targetUrl: string | null = null;
  if (dest === 'url') {
    targetUrl = String(formData.get('targetUrl') ?? '').trim();
    if (!isSafeExternalUrl(targetUrl)) return { error: '遷移先 URL は http(s):// から入力してください' };
  } else {
    formId = String(formData.get('formId') ?? '') || null;
    if (!formId) return { error: '遷移先のフォームを選んでください' };
    const f = await prisma.leadForm.findUnique({ where: { id: formId }, select: { id: true } });
    if (!f) return { error: 'フォームが見つかりません' };
  }
  if (playerId) {
    const p = await prisma.player.findUnique({ where: { id: playerId }, select: { id: true } });
    if (!p) return { error: '端末が見つかりません' };
  }
  return { name, placement, code, formId, targetUrl, playerId, isActive };
}

export async function createLeadQr(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await requireGlobalAdmin();
  const input = await readQrInput(formData);
  if ('error' in input) return input;
  const code = input.code || (await generateUniqueQrCode());
  if (await prisma.leadQr.findUnique({ where: { code }, select: { id: true } })) {
    return { error: 'そのコードは使われています' };
  }
  const qr = await prisma.leadQr.create({ data: { ...input, code, isActive: true, createdById: user.id } });
  await audit({ user, action: 'LEAD_QR_CHANGED', targetKind: 'leadQr', targetId: qr.id, meta: { op: 'qr_create', code, name: qr.name } });
  revalidatePath('/admin/lead-qr');
  redirect(`/admin/lead-qr/qr/${qr.id}`);
}

export async function updateLeadQr(qrId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await requireGlobalAdmin();
  const before = await prisma.leadQr.findUnique({ where: { id: qrId } });
  if (!before) return { error: 'QR が見つかりません' };
  const input = await readQrInput(formData);
  if ('error' in input) return input;
  // 掲出済みの QR のコードを変えると印刷物・画像が無効になるので、コードはここでは変えない
  const { code: _ignored, ...data } = input;
  await prisma.leadQr.update({ where: { id: qrId }, data });
  await audit({
    user,
    action: 'LEAD_QR_CHANGED',
    targetKind: 'leadQr',
    targetId: qrId,
    meta: {
      op: 'qr_update',
      code: before.code,
      before: { formId: before.formId, targetUrl: before.targetUrl, isActive: before.isActive },
      after: { formId: data.formId, targetUrl: data.targetUrl, isActive: data.isActive },
    },
  });
  revalidatePath('/admin/lead-qr');
  revalidatePath(`/admin/lead-qr/qr/${qrId}`);
  return { ok: true };
}

export async function deleteLeadQr(qrId: string) {
  const user = await requireGlobalAdmin();
  const qr = await prisma.leadQr.findUnique({
    where: { id: qrId },
    select: { code: true, name: true, _count: { select: { scans: true } } },
  });
  if (!qr) redirect('/admin/lead-qr');
  // 読み取り実績がある QR は消すと実績も消えるので、無効化だけにしてもらう
  if (qr._count.scans > 0) redirect(`/admin/lead-qr/qr/${qrId}?error=has_scans`);
  await prisma.leadQr.delete({ where: { id: qrId } });
  await audit({ user, action: 'LEAD_QR_CHANGED', targetKind: 'leadQr', targetId: qrId, meta: { op: 'qr_delete', code: qr.code, name: qr.name } });
  revalidatePath('/admin/lead-qr');
  redirect('/admin/lead-qr');
}

// ─── 申し込み ────────────────────────────────────────────────

const STATUSES: LeadSubmissionStatus[] = ['NEW', 'CONTACTED', 'WON', 'LOST'];

export async function updateLeadSubmission(submissionId: string, formData: FormData) {
  await requireGlobalAdmin();
  const status = String(formData.get('status') ?? '') as LeadSubmissionStatus;
  const memo = String(formData.get('memo') ?? '').slice(0, 2000);
  if (!STATUSES.includes(status)) return;
  const sub = await prisma.leadSubmission.update({
    where: { id: submissionId },
    data: { status, memo },
    select: { formId: true },
  });
  revalidatePath(`/admin/lead-qr/forms/${sub.formId}`);
  revalidatePath('/admin/lead-qr');
}
