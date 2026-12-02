// /f/<slug> — 広告主募集の申し込みフォーム (公開・ログイン不要)。
// 項目は管理画面 /admin/lead-qr/forms/<id> で編集する。

import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import { parseLeadFields } from '@/lib/lead-form-fields';
import { CODE_RE } from '@/lib/lead-qr';
import { LeadPublicShell } from '../shell';
import { LeadPublicForm } from './lead-form';

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<{ q?: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const form = await prisma.leadForm.findUnique({ where: { slug }, select: { title: true } });
  return { title: form ? `${form.title} — MatchUp` : 'MatchUp', robots: 'noindex, nofollow' };
}

export default async function LeadFormPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const { q } = await searchParams;
  const form = await prisma.leadForm.findUnique({ where: { slug } });
  if (!form) notFound();

  if (!form.isOpen) {
    return (
      <LeadPublicShell title={form.title}>
        <p className="text-neutral-700">このフォームの受付は終了しました。</p>
      </LeadPublicShell>
    );
  }

  const qrCode = q && CODE_RE.test(q.toLowerCase()) ? q.toLowerCase() : null;
  return (
    <LeadPublicShell title={form.title} description={form.description}>
      <LeadPublicForm
        slug={form.slug}
        qrCode={qrCode}
        fields={parseLeadFields(form.fieldsJson)}
        submitLabel={form.submitLabel}
        thanksMessage={form.thanksMessage}
      />
    </LeadPublicShell>
  );
}
