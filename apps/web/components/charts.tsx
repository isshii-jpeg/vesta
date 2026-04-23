'use client';

import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { DailyChartPoint, HourlyStat } from '@/lib/stats';

const BRAND = '#dc2626'; // tailwind red-600
const BRAND_LIGHT = '#fca5a5'; // red-300

export function HourlyPlaysChart({ data }: { data: HourlyStat[] }) {
  return (
    <div className="h-56 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="#f1f5f9" vertical={false} />
          <XAxis
            dataKey="hourLabel"
            tick={{ fontSize: 11, fill: '#64748b' }}
            interval={2}
          />
          <YAxis
            tick={{ fontSize: 11, fill: '#64748b' }}
            allowDecimals={false}
            width={32}
          />
          <Tooltip
            cursor={{ fill: '#fef2f2' }}
            contentStyle={{ fontSize: 12, borderRadius: 6 }}
            formatter={(v) => [`${Number(v)} 回`, '再生']}
            labelFormatter={(l) => `${l} (JST)`}
          />
          <Bar dataKey="plays" fill={BRAND} radius={[2, 2, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function DailyPlaysAndCostChart({ data }: { data: DailyChartPoint[] }) {
  return (
    <div className="h-72 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="#f1f5f9" vertical={false} />
          <XAxis
            dataKey="date"
            tick={{ fontSize: 11, fill: '#64748b' }}
            interval={Math.max(0, Math.floor(data.length / 10))}
          />
          <YAxis
            yAxisId="plays"
            tick={{ fontSize: 11, fill: '#64748b' }}
            allowDecimals={false}
            width={32}
          />
          <YAxis
            yAxisId="yen"
            orientation="right"
            tick={{ fontSize: 11, fill: '#64748b' }}
            width={56}
            tickFormatter={(v: number) => `¥${(v / 1000).toFixed(0)}k`}
          />
          <Tooltip
            contentStyle={{ fontSize: 12, borderRadius: 6 }}
            formatter={(v, name) => {
              const num = Number(v);
              return name === 'totalJpy'
                ? [`¥${num.toLocaleString('ja-JP')}`, '費用 (税込)']
                : [`${num} 回`, '再生回数'];
            }}
            labelFormatter={(l) => `${l}`}
          />
          <Line
            yAxisId="plays"
            type="monotone"
            dataKey="plays"
            stroke={BRAND}
            strokeWidth={2}
            dot={false}
            name="plays"
          />
          <Line
            yAxisId="yen"
            type="monotone"
            dataKey="totalJpy"
            stroke={BRAND_LIGHT}
            strokeDasharray="4 4"
            strokeWidth={2}
            dot={false}
            name="totalJpy"
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
