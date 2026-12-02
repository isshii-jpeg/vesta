// 申し込みフォームの編集・申し込み一覧

import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireGlobalAdmin } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { formatJst } from '@/lib/ad-insertion';
import { formatLeadValue, parseLeadFields, type LeadValues } from '@/lib/lead-form-fields';
import { DEVICE_TYPE_LABEL, SUBMISSION_STATUS_LABEL, getLeadStats, lastNDaysRange, publicOrigin } from '@/lib/lead-qr';
import { SubmitButton } from '@/components/submit-button';
import type { LeadSubmissionStatus } from '@prisma/client';
import { deleteLeadForm, updateLeadSubmission } from '../../actions';
import { LeadStatsPanel, PeriodTabs, parseDays } from '../../stats-panel';
import { LeadFormEditor } from './form-editor';

export const dynamic = 'force-dynamic';

const STATUS_STYLE: Record<LeadSubmissionStatus, string> = {
  NEW: 'bg-brand-600 text-white',
  CONTACTED: 'bg-amber-100 text-amber-900',
  WON: 'bg-green-100 text-green-800',
  LOST: 'bg-neutral-200 text-neutral-600',
};

export default async function LeadFormDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ days?: string; status?: string; error?: string }>;
}) {
  await requireGlobalAdmin();
  const { id } = await params;
  const sp = await searchParams;
  const days = parseDays(sp.days);
  const statusFilter = (Object.keys(SUBMISSION_STATUS_LABEL) as LeadSubmissionStatus[]).find((s) => s === sp.status);

  const form = await prisma.leadForm.findUnique({
    where: { id },
    include: { qrs: { select: { id: true, name: true, code: true, isActive: true }, orderBy: { createdAt: 'asc' } } },
  });
  if (!form) notFound();

  const [stats, origin, submissions, statusCounts] = await Promise.all([
    getLeadStats({ range: lastNDaysRange(days), formId: form.id }),
    publicOrigin(),
    prisma.leadSubmission.findMany({
      where: { formId: form.id, ...(statusFilter ? { status: statusFilter } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: { qr: { select: { id: true, name: true, placement: true } } },
    }),
    prisma.leadSubmission.groupBy({ by: ['status'], where: { formId: form.id }, _count: true }),
  ]);
  const countBy = new Map(statusCounts.map((r) => [r.status, r._count]));
  const totalSubs = statusCounts.reduce((s, r) => s + r._count, 0);
  const base = `/admin/lead-qr/forms/${form.id}`;

  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin/lead-qr" className="text-sm text-neutral-500 hover:underline">
          ← 広告主募集 QR
        </Link>
        <h1 className="mt-1 text-2xl font-bold">
          {form.name}
          {!form.isOpen && <span className="ml-2 rounded bg-neutral-200 px-2 py-0.5 align-middle text-xs text-neutral-600">受付停止</span>}
        </h1>
        <p className="mt-1 text-sm text-neutral-600">
          このフォームへの QR:{' '}
          {form.qrs.length === 0
            ? 'まだありません'
            : form.qrs.map((q, i) => (
                <span key={q.id}>
                  {i > 0 && '、'}
                  <Link href={`/admin/lead-qr/qr/${q.id}`} className="text-brand-700 hover:underline">
                    {q.name}
                  </Link>
                </span>
              ))}
        </p>
      </div>

      {sp.error === 'has_submissions' && (
        <p className="rounded bg-amber-50 px-4 py-3 text-sm text-amber-900">
          申し込みがあるフォームは削除できません (実績が消えるため)。使わなくなったら「受付中」をオフにしてください。
        </p>
      )}

      <LeadFormEditor
        formId={form.id}
        origin={origin}
        initialMeta={{
          name: form.name,
          slug: form.slug,
          title: form.title,
          description: form.description,
          submitLabel: form.submitLabel,
          thanksMessage: form.thanksMessage,
          isOpen: form.isOpen,
          notifyEmails: form.notifyEmails.join(', '),
        }}
        initialFields={parseLeadFields(form.fieldsJson)}
      />

      <div className="flex items-center justify-between pt-4">
        <h2 className="text-lg font-semibold">実績 (このフォーム全体)</h2>
        <PeriodTabs basePath={base} days={days} />
      </div>
      <LeadStatsPanel stats={stats} showBreakdowns={false} />

      <section id="submissions" className="rounded-lg border border-neutral-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-100 px-5 py-3">
          <h2 className="font-semibold">申し込み ({totalSubs})</h2>
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <FilterLink href={`${base}#submissions`} active={!statusFilter}>
              すべて {totalSubs}
            </FilterLink>
            {(Object.keys(SUBMISSION_STATUS_LABEL) as LeadSubmissionStatus[]).map((s) => (
              <FilterLink key={s} href={`${base}?status=${s}#submissions`} active={statusFilter === s}>
                {SUBMISSION_STATUS_LABEL[s]} {countBy.get(s) ?? 0}
              </FilterLink>
            ))}
            <a href={`${base}/submissions.csv`} className="ml-2 rounded border border-neutral-300 px-2.5 py-1 text-neutral-700 hover:bg-neutral-50">
              CSV ダウンロード
            </a>
          </div>
        </div>
        {submissions.length === 0 ? (
          <p className="px-5 py-6 text-sm text-neutral-500">まだありません。</p>
        ) : (
          <ul className="divide-y divide-neutral-100">
            {submissions.map((s) => {
              const fields = parseLeadFields(s.fieldsJson).filter((f) => f.type !== 'note');
              const values = (s.dataJson ?? {}) as LeadValues;
              return (
                <li key={s.id} className="grid gap-4 px-5 py-4 lg:grid-cols-[1fr_280px]">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-500">
                      <span className={`rounded px-1.5 py-0.5 font-semibold ${STATUS_STYLE[s.status]}`}>{SUBMISSION_STATUS_LABEL[s.status]}</span>
                      <span className="tabular-nums">{formatJst(s.createdAt)}</span>
                      <span>
                        流入元:{' '}
                        {s.qr ? (
                          <Link href={`/admin/lead-qr/qr/${s.qr.id}`} className="text-brand-700 hover:underline">
                            {s.qr.name}
                          </Link>
                        ) : (
                          'QR 以外'
                        )}
                      </span>
                      <span>
                        {DEVICE_TYPE_LABEL[s.deviceType] ?? s.deviceType} · {s.os} · {s.browser}
                      </span>
                    </div>
                    <dl className="mt-2 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[160px_1fr]">
                      {fields.map((f) => (
                        <div key={f.id} className="contents">
                          <dt className="text-neutral-500">{f.label}</dt>
                          <dd className="whitespace-pre-wrap break-words">{formatLeadValue(values[f.id]) || <span className="text-neutral-300">—</span>}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                  <form action={updateLeadSubmission.bind(null, s.id)} className="space-y-2 text-sm">
                    <select name="status" defaultValue={s.status} className="block w-full rounded-md border border-neutral-300 px-2 py-1.5">
                      {(Object.keys(SUBMISSION_STATUS_LABEL) as LeadSubmissionStatus[]).map((st) => (
                        <option key={st} value={st}>
                          {SUBMISSION_STATUS_LABEL[st]}
                        </option>
                      ))}
                    </select>
                    <textarea
                      name="memo"
                      rows={2}
                      defaultValue={s.memo}
                      placeholder="対応メモ"
                      className="block w-full rounded-md border border-neutral-300 px-2 py-1.5"
                    />
                    <SubmitButton variant="secondary" size="sm" pendingText="保存中…">
                      更新
                    </SubmitButton>
                  </form>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {totalSubs === 0 && (
        <form action={deleteLeadForm.bind(null, form.id)}>
          <SubmitButton variant="secondary" size="sm" pendingText="削除中…">
            このフォームを削除
          </SubmitButton>
        </form>
      )}
    </div>
  );
}

function FilterLink({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      scroll={false}
      className={active ? 'rounded bg-neutral-900 px-2.5 py-1 font-medium text-white' : 'rounded px-2.5 py-1 text-neutral-600 hover:bg-neutral-100'}
    >
      {children}
    </Link>
  );
}
