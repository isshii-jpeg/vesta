// 読み取り・申し込みの集計表示 (一覧 / QR 詳細 / フォーム詳細で共用)

import Link from 'next/link';
import type { LeadStats } from '@/lib/lead-qr';
import { LeadBreakdown, LeadDailyChart, LeadHourlyChart } from './charts';

export const PERIOD_OPTIONS = [7, 30, 90, 365] as const;

export function parseDays(v: string | undefined): number {
  const n = Number(v);
  return (PERIOD_OPTIONS as readonly number[]).includes(n) ? n : 30;
}

export function PeriodTabs({ basePath, days, extra = '' }: { basePath: string; days: number; extra?: string }) {
  return (
    <div className="inline-flex rounded-md border border-neutral-200 bg-white p-0.5 text-xs">
      {PERIOD_OPTIONS.map((d) => (
        <Link
          key={d}
          href={`${basePath}?days=${d}${extra}`}
          scroll={false}
          className={
            d === days
              ? 'rounded bg-neutral-900 px-2.5 py-1 font-medium text-white'
              : 'rounded px-2.5 py-1 text-neutral-600 hover:bg-neutral-100'
          }
        >
          {d === 365 ? '1 年' : `${d} 日`}
        </Link>
      ))}
    </div>
  );
}

function Kpi({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-lg border border-neutral-200 bg-white px-4 py-3">
      <div className="text-xs text-neutral-500">{label}</div>
      <div className="mt-1 text-2xl font-bold tabular-nums">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-neutral-400">{sub}</div>}
    </div>
  );
}

export function LeadStatsPanel({ stats, showBreakdowns = true }: { stats: LeadStats; showBreakdowns?: boolean }) {
  const t = stats.totals;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="QR 読み取り" value={t.scans.toLocaleString('ja-JP')} sub={t.bots ? `自動アクセス ${t.bots} 件は除外` : undefined} />
        <Kpi label="ユニーク読み取り" value={t.unique.toLocaleString('ja-JP')} sub="同じ端末の重複を除く" />
        <Kpi label="申し込み" value={t.submissions.toLocaleString('ja-JP')} />
        <Kpi label="申し込み率" value={t.cvr === null ? '—' : `${(t.cvr * 100).toFixed(1)}%`} sub="QR 経由の申し込み ÷ ユニーク" />
      </div>
      <section className="rounded-lg border border-neutral-200 bg-white p-4">
        <h3 className="text-sm font-semibold text-neutral-700">日別の推移</h3>
        <div className="mt-2">
          <LeadDailyChart data={stats.daily} />
        </div>
      </section>
      {showBreakdowns && (
        <div className="grid gap-4 lg:grid-cols-[2fr_3fr]">
          <section className="rounded-lg border border-neutral-200 bg-white p-4">
            <h3 className="text-sm font-semibold text-neutral-700">時間帯別の読み取り</h3>
            <div className="mt-2">
              <LeadHourlyChart data={stats.hourly} />
            </div>
          </section>
          <section className="grid gap-5 rounded-lg border border-neutral-200 bg-white p-4 sm:grid-cols-3">
            <LeadBreakdown title="端末の種類" rows={stats.byDevice} />
            <LeadBreakdown title="OS" rows={stats.byOs} />
            <LeadBreakdown title="ブラウザ / アプリ" rows={stats.byBrowser} />
          </section>
        </div>
      )}
    </div>
  );
}
