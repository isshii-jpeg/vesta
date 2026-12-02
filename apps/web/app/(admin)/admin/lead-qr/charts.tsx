'use client';

import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { LeadCount, LeadDailyPoint } from '@/lib/lead-qr';

const SCANS = '#0c2340';
const UNIQUE = '#64748b';
const SUBMIT = '#dc2626';

const SERIES_LABEL: Record<string, string> = { scans: '読み取り', unique: 'ユニーク', submissions: '申し込み' };

export function LeadDailyChart({ data }: { data: LeadDailyPoint[] }) {
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="#f1f5f9" vertical={false} />
          <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748b' }} interval={Math.max(0, Math.floor(data.length / 10))} />
          <YAxis tick={{ fontSize: 11, fill: '#64748b' }} allowDecimals={false} width={32} />
          <Tooltip
            contentStyle={{ fontSize: 12, borderRadius: 6 }}
            formatter={(v, name) => [`${Number(v)}`, SERIES_LABEL[String(name)] ?? String(name)]}
          />
          <Legend formatter={(v) => SERIES_LABEL[String(v)] ?? String(v)} wrapperStyle={{ fontSize: 12 }} />
          <Line type="monotone" dataKey="scans" stroke={SCANS} strokeWidth={2} dot={false} />
          <Line type="monotone" dataKey="unique" stroke={UNIQUE} strokeWidth={1.5} strokeDasharray="4 4" dot={false} />
          <Line type="monotone" dataKey="submissions" stroke={SUBMIT} strokeWidth={2} dot={{ r: 2 }} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function LeadHourlyChart({ data }: { data: { hourLabel: string; scans: number }[] }) {
  return (
    <div className="h-48 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="#f1f5f9" vertical={false} />
          <XAxis dataKey="hourLabel" tick={{ fontSize: 11, fill: '#64748b' }} interval={2} />
          <YAxis tick={{ fontSize: 11, fill: '#64748b' }} allowDecimals={false} width={32} />
          <Tooltip
            cursor={{ fill: '#f1f5f9' }}
            contentStyle={{ fontSize: 12, borderRadius: 6 }}
            formatter={(v) => [`${Number(v)} 回`, '読み取り']}
            labelFormatter={(l) => `${l} (JST)`}
          />
          <Bar dataKey="scans" fill={SCANS} radius={[2, 2, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

// 内訳は横棒 + 数値のシンプルな表で出す (円グラフより読み比べやすい)
export function LeadBreakdown({ title, rows }: { title: string; rows: LeadCount[] }) {
  const total = rows.reduce((s, r) => s + r.count, 0);
  return (
    <div>
      <h3 className="text-sm font-semibold text-neutral-700">{title}</h3>
      {rows.length === 0 ? (
        <p className="mt-2 text-xs text-neutral-400">データなし</p>
      ) : (
        <ul className="mt-2 space-y-1.5">
          {rows.slice(0, 8).map((r) => {
            const pct = total ? (r.count / total) * 100 : 0;
            return (
              <li key={r.label} className="text-xs">
                <div className="flex justify-between">
                  <span className="text-neutral-700">{r.label}</span>
                  <span className="tabular-nums text-neutral-500">
                    {r.count} <span className="text-neutral-400">({pct.toFixed(0)}%)</span>
                  </span>
                </div>
                <div className="mt-0.5 h-1.5 rounded bg-neutral-100">
                  <div className="h-1.5 rounded bg-[#0c2340]" style={{ width: `${pct}%` }} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
