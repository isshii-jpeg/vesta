// 広告主募集 QR (グローバル管理者専用)
//
// サイネージ等に出す「この画面に広告を」の QR を発行し、読み取り → 申し込みまでを計測する。
// QR の飛び先 /q/<code>、申し込みフォーム /f/<slug> は公開ページ。

import Link from 'next/link';
import { requireGlobalAdmin } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { getLeadStats, lastNDaysRange, publicOrigin, qrShortPath } from '@/lib/lead-qr';
import { SubmitButton } from '@/components/submit-button';
import { createLeadForm } from './actions';
import { QrSettingsForm } from './qr-settings-form';
import { LeadStatsPanel, PeriodTabs, parseDays } from './stats-panel';

export const dynamic = 'force-dynamic';

export default async function LeadQrPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  await requireGlobalAdmin();
  const days = parseDays((await searchParams).days);
  const range = lastNDaysRange(days);

  const [forms, players, stats, newCounts, origin] = await Promise.all([
    prisma.leadForm.findMany({
      orderBy: { createdAt: 'desc' },
      include: { _count: { select: { submissions: true, qrs: true } } },
    }),
    prisma.player.findMany({ select: { id: true, name: true, location: true }, orderBy: { name: 'asc' } }),
    getLeadStats({ range }),
    prisma.leadSubmission.groupBy({ by: ['formId'], where: { status: 'NEW' }, _count: true }),
    publicOrigin(),
  ]);
  const newByForm = new Map(newCounts.map((r) => [r.formId, r._count]));
  const qrs = await prisma.leadQr.findMany({
    orderBy: { createdAt: 'desc' },
    select: { id: true, code: true, isActive: true, form: { select: { name: true } }, targetUrl: true },
  });
  const qrMeta = new Map(qrs.map((q) => [q.id, q]));
  const rows = [...stats.byQr].sort((a, b) => b.scans - a.scans || a.name.localeCompare(b.name));

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">広告主募集 QR</h1>
          <p className="mt-1 max-w-3xl text-sm text-neutral-600">
            サイネージに出す広告主募集の QR と、その先の申し込みフォームを作って、読み取り数・申し込み数を計測します。
            掲出先 (全施設 / 施設ごと / チラシ など) ごとに QR を分けると、流入元別の実績が取れます。
          </p>
        </div>
        <PeriodTabs basePath="/admin/lead-qr" days={days} />
      </div>

      <LeadStatsPanel stats={stats} />

      <section className="rounded-lg border border-neutral-200 bg-white">
        <div className="flex items-center justify-between border-b border-neutral-100 px-5 py-3">
          <h2 className="font-semibold">QR コード ({qrs.length})</h2>
          <span className="text-xs text-neutral-500">直近 {days === 365 ? '1 年' : `${days} 日`}の実績</span>
        </div>
        {rows.length === 0 ? (
          <p className="px-5 py-6 text-sm text-neutral-500">まだありません。下のフォームから発行してください。</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-neutral-50 text-left text-xs text-neutral-500">
                <tr>
                  <th className="px-5 py-2 font-medium">名前 / 掲出先</th>
                  <th className="px-3 py-2 font-medium">URL</th>
                  <th className="px-3 py-2 font-medium">遷移先</th>
                  <th className="px-3 py-2 text-right font-medium">読み取り</th>
                  <th className="px-3 py-2 text-right font-medium">ユニーク</th>
                  <th className="px-3 py-2 text-right font-medium">申し込み</th>
                  <th className="px-5 py-2 text-right font-medium">申し込み率</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {rows.map((r) => {
                  const m = qrMeta.get(r.qrId);
                  return (
                    <tr key={r.qrId} className="hover:bg-neutral-50">
                      <td className="px-5 py-2.5">
                        <Link href={`/admin/lead-qr/qr/${r.qrId}`} className="font-medium text-brand-700 hover:underline">
                          {r.name}
                        </Link>
                        {!m?.isActive && <span className="ml-2 rounded bg-neutral-200 px-1.5 py-0.5 text-[10px] text-neutral-600">停止中</span>}
                        <div className="text-xs text-neutral-500">
                          {[r.placement, r.playerName && `端末: ${r.playerName}`].filter(Boolean).join(' · ') || '—'}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-xs text-neutral-600">
                        {origin.replace(/^https?:\/\//, '')}
                        {qrShortPath(r.code)}
                      </td>
                      <td className="px-3 py-2.5 text-xs text-neutral-600">
                        {m?.form ? m.form.name : m?.targetUrl ? <span className="break-all">{m.targetUrl}</span> : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{r.scans}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{r.unique}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{r.submissions}</td>
                      <td className="px-5 py-2.5 text-right tabular-nums">
                        {r.unique ? `${((r.submissions / r.unique) * 100).toFixed(1)}%` : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-lg border border-neutral-200 bg-white p-5">
          <h2 className="font-semibold">QR を発行</h2>
          {forms.length === 0 ? (
            <p className="mt-2 text-sm text-neutral-500">先に申し込みフォームを作ると、QR の遷移先に選べます (外部 URL も指定できます)。</p>
          ) : null}
          <div className="mt-3">
            <QrSettingsForm
              mode="create"
              forms={forms.map((f) => ({ id: f.id, name: f.name }))}
              players={players}
            />
          </div>
        </section>

        <section className="rounded-lg border border-neutral-200 bg-white p-5">
          <h2 className="font-semibold">申し込みフォーム</h2>
          {forms.length === 0 ? (
            <p className="mt-2 text-sm text-neutral-500">まだありません。</p>
          ) : (
            <ul className="mt-2 divide-y divide-neutral-100 text-sm">
              {forms.map((f) => {
                const n = newByForm.get(f.id) ?? 0;
                return (
                  <li key={f.id} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <Link href={`/admin/lead-qr/forms/${f.id}`} className="font-medium text-brand-700 hover:underline">
                        {f.name}
                      </Link>
                      {!f.isOpen && <span className="ml-2 rounded bg-neutral-200 px-1.5 py-0.5 text-[10px] text-neutral-600">受付停止</span>}
                      <div className="truncate text-xs text-neutral-500">
                        /f/{f.slug} · QR {f._count.qrs} 個 · 申し込み {f._count.submissions} 件
                      </div>
                    </div>
                    {n > 0 && (
                      <span className="shrink-0 rounded-full bg-brand-600 px-2 py-0.5 text-xs font-semibold text-white">未対応 {n}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <form action={createLeadForm} className="mt-4 flex gap-2 border-t border-neutral-100 pt-4">
            <input
              name="name"
              placeholder="管理用の名前 (例: 2026 冬 広告主募集)"
              className="min-w-0 flex-1 rounded-md border border-neutral-300 px-3 py-2 text-sm"
            />
            <SubmitButton pendingText="作成中…">フォームを作る</SubmitButton>
          </form>
        </section>
      </div>
    </div>
  );
}
