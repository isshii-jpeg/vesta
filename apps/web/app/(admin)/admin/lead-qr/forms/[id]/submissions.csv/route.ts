// 申し込みの CSV (グローバル管理者のみ)。Excel で開けるよう BOM 付き UTF-8。
// 列は「今のフォームの項目」+「過去の申し込みにだけある項目」。

import { NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { formatJst } from '@/lib/ad-insertion';
import { formatLeadValue, parseLeadFields, type LeadField, type LeadValues } from '@/lib/lead-form-fields';
import { DEVICE_TYPE_LABEL, SUBMISSION_STATUS_LABEL } from '@/lib/lead-qr';

export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user || user.role !== 'ADMIN') return new NextResponse('forbidden', { status: 403 });
  const { id } = await params;
  const form = await prisma.leadForm.findUnique({ where: { id } });
  if (!form) return new NextResponse('not found', { status: 404 });

  const subs = await prisma.leadSubmission.findMany({
    where: { formId: id },
    orderBy: { createdAt: 'asc' },
    include: { qr: { select: { name: true, code: true, placement: true } } },
  });

  const cols = new Map<string, LeadField>();
  for (const f of parseLeadFields(form.fieldsJson)) if (f.type !== 'note') cols.set(f.id, f);
  for (const s of subs) for (const f of parseLeadFields(s.fieldsJson)) if (f.type !== 'note' && !cols.has(f.id)) cols.set(f.id, f);
  const fieldCols = [...cols.values()];

  const header = ['申し込み日時', 'ステータス', 'メモ', ...fieldCols.map((f) => f.label), '流入元 QR', 'QR コード', '掲出先', '端末の種類', 'OS', 'ブラウザ'];
  const lines = [header];
  for (const s of subs) {
    const v = (s.dataJson ?? {}) as LeadValues;
    lines.push([
      formatJst(s.createdAt),
      SUBMISSION_STATUS_LABEL[s.status],
      s.memo,
      ...fieldCols.map((f) => formatLeadValue(v[f.id])),
      s.qr?.name ?? '',
      s.qr?.code ?? '',
      s.qr?.placement ?? '',
      DEVICE_TYPE_LABEL[s.deviceType] ?? s.deviceType,
      s.os,
      s.browser,
    ]);
  }
  const csv = '﻿' + lines.map((r) => r.map(cell).join(',')).join('\r\n');
  const filename = `lead-${form.slug}-${new Date().toISOString().slice(0, 10)}.csv`;
  return new NextResponse(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'private, no-store',
    },
  });
}

// Excel で数式として解釈されないよう、= + - @ で始まる値の頭に ' を付ける
function cell(v: string): string {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return `"${safe.replace(/"/g, '""')}"`;
}
