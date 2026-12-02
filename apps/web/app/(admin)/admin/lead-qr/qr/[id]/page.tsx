// 広告主募集 QR の詳細: QR 画像のダウンロード・設定・実績

import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireGlobalAdmin } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { formatJst } from '@/lib/ad-insertion';
import { formPath, getLeadStats, lastNDaysRange, publicOrigin, qrShortPath } from '@/lib/lead-qr';
import { SubmitButton } from '@/components/submit-button';
import { deleteLeadQr } from '../../actions';
import { QrSettingsForm } from '../../qr-settings-form';
import { LeadStatsPanel, PeriodTabs, parseDays } from '../../stats-panel';
import { CopyButton } from '../../copy-button';

export const dynamic = 'force-dynamic';

export default async function LeadQrDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ days?: string; error?: string }>;
}) {
  await requireGlobalAdmin();
  const { id } = await params;
  const sp = await searchParams;
  const days = parseDays(sp.days);

  const qr = await prisma.leadQr.findUnique({
    where: { id },
    include: {
      form: { select: { id: true, name: true, slug: true } },
      player: { select: { id: true, name: true } },
      _count: { select: { scans: true, submissions: true } },
    },
  });
  if (!qr) notFound();

  const [forms, players, stats, origin, recent] = await Promise.all([
    prisma.leadForm.findMany({ select: { id: true, name: true }, orderBy: { createdAt: 'desc' } }),
    prisma.player.findMany({ select: { id: true, name: true, location: true }, orderBy: { name: 'asc' } }),
    getLeadStats({ range: lastNDaysRange(days), qrIds: [qr.id] }),
    publicOrigin(),
    prisma.leadQrScan.findMany({
      where: { qrId: qr.id },
      orderBy: { scannedAt: 'desc' },
      take: 20,
      select: { id: true, scannedAt: true, deviceType: true, os: true, browser: true, isBot: true, _count: { select: { submissions: true } } },
    }),
  ]);
  const shortUrl = `${origin}${qrShortPath(qr.code)}`;
  const img = `/admin/lead-qr/qr/${qr.id}/image`;

  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin/lead-qr" className="text-sm text-neutral-500 hover:underline">
          ← 広告主募集 QR
        </Link>
        <h1 className="mt-1 text-2xl font-bold">
          {qr.name}
          {!qr.isActive && <span className="ml-2 rounded bg-neutral-200 px-2 py-0.5 align-middle text-xs text-neutral-600">停止中</span>}
        </h1>
        <p className="mt-1 text-sm text-neutral-600">
          {[qr.placement, qr.player && `端末: ${qr.player.name}`].filter(Boolean).join(' · ') || '掲出先メモなし'} · 発行{' '}
          {formatJst(qr.createdAt)}
        </p>
      </div>

      {sp.error === 'has_scans' && (
        <p className="rounded bg-amber-50 px-4 py-3 text-sm text-amber-900">
          読み取り実績がある QR は削除できません (実績が消えるため)。使わなくなったら「有効」をオフにしてください。
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
        <section className="rounded-lg border border-neutral-200 bg-white p-5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`${img}?format=svg&color=navy`} alt={`QR: ${shortUrl}`} className="mx-auto aspect-square w-full max-w-[260px]" />
          <div className="mt-3 flex items-center gap-2 rounded bg-neutral-50 px-2 py-1.5">
            <code className="min-w-0 flex-1 truncate text-xs">{shortUrl}</code>
            <CopyButton text={shortUrl} />
          </div>
          <div className="mt-4 space-y-2 text-sm">
            <div className="font-medium">ダウンロード</div>
            <div className="grid grid-cols-2 gap-2">
              <a href={`${img}?format=png&size=2048&color=navy&download=1`} className="rounded border border-neutral-300 px-2 py-1.5 text-center hover:bg-neutral-50">
                PNG (紺)
              </a>
              <a href={`${img}?format=png&size=2048&color=black&download=1`} className="rounded border border-neutral-300 px-2 py-1.5 text-center hover:bg-neutral-50">
                PNG (黒)
              </a>
              <a href={`${img}?format=svg&color=navy&download=1`} className="rounded border border-neutral-300 px-2 py-1.5 text-center hover:bg-neutral-50">
                SVG (紺)
              </a>
              <a href={`${img}?format=svg&color=black&download=1`} className="rounded border border-neutral-300 px-2 py-1.5 text-center hover:bg-neutral-50">
                SVG (黒)
              </a>
            </div>
            <p className="text-xs text-neutral-500">
              広告画像に貼るときは白い余白ごと使ってください。動作確認は
              {qr.form ? (
                <>
                  {' '}
                  <a href={formPath(qr.form.slug)} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
                    フォームを直接開く
                  </a>{' '}
                  と読み取り数に入りません。
                </>
              ) : (
                ' 遷移先 URL を直接開くと読み取り数に入りません。'
              )}
            </p>
          </div>
        </section>

        <section className="rounded-lg border border-neutral-200 bg-white p-5">
          <h2 className="font-semibold">設定</h2>
          <div className="mt-3">
            <QrSettingsForm
              mode="edit"
              forms={forms}
              players={players}
              initial={{
                id: qr.id,
                name: qr.name,
                placement: qr.placement,
                code: qr.code,
                formId: qr.formId,
                targetUrl: qr.targetUrl,
                playerId: qr.playerId,
                isActive: qr.isActive,
              }}
            />
          </div>
          {qr.form && (
            <p className="mt-4 text-sm text-neutral-600">
              遷移先フォーム:{' '}
              <Link href={`/admin/lead-qr/forms/${qr.form.id}`} className="text-brand-700 hover:underline">
                {qr.form.name}
              </Link>
            </p>
          )}
          {qr._count.scans === 0 && (
            <form action={deleteLeadQr.bind(null, qr.id)} className="mt-4 border-t border-neutral-100 pt-4">
              <SubmitButton variant="secondary" size="sm" pendingText="削除中…">
                この QR を削除
              </SubmitButton>
            </form>
          )}
        </section>
      </div>

      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">実績</h2>
        <PeriodTabs basePath={`/admin/lead-qr/qr/${qr.id}`} days={days} />
      </div>
      <LeadStatsPanel stats={stats} />

      <section className="rounded-lg border border-neutral-200 bg-white">
        <h3 className="border-b border-neutral-100 px-5 py-3 text-sm font-semibold">最近の読み取り</h3>
        {recent.length === 0 ? (
          <p className="px-5 py-4 text-sm text-neutral-500">まだありません。</p>
        ) : (
          <ul className="divide-y divide-neutral-100 text-sm">
            {recent.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-2">
                <span className="tabular-nums text-neutral-700">{formatJst(s.scannedAt)}</span>
                <span className="text-xs text-neutral-500">
                  {s.isBot ? '自動アクセス (集計対象外)' : `${s.os} · ${s.browser}`}
                  {s._count.submissions > 0 && <span className="ml-2 rounded bg-brand-50 px-1.5 py-0.5 text-brand-700">申し込みあり</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
