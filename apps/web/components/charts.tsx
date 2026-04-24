'use client';

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { DailyChartPoint, HourlyStat, AudienceBuckets } from '@/lib/stats';

const AGE_LABEL: Record<string, string> = {
  UNDER_18: '〜17',
  AGE_18_24: '18-24',
  AGE_25_34: '25-34',
  AGE_35_44: '35-44',
  AGE_45_54: '45-54',
  AGE_55_64: '55-64',
  AGE_65_PLUS: '65〜',
  UNKNOWN: '不明',
};
const GENDER_LABEL: Record<string, string> = {
  MALE: '男性',
  FEMALE: '女性',
  UNKNOWN: '不明',
};
const GENDER_COLOR: Record<string, string> = {
  MALE: '#3b82f6',
  FEMALE: '#dc2626',
  UNKNOWN: '#9ca3af',
};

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

export function AudienceAgeChart({ data }: { data: AudienceBuckets['byAge'] }) {
  // suppressed (k-匿名性違反) は表示時に "*" 扱いするが、Bar の高さは入れる
  const sorted = [...data].sort(
    (a, b) => Object.keys(AGE_LABEL).indexOf(a.bucket) - Object.keys(AGE_LABEL).indexOf(b.bucket),
  );
  const chart = sorted.map((d) => ({
    label: AGE_LABEL[d.bucket] ?? d.bucket,
    count: d.count,
    suppressed: d.suppressed,
  }));
  return (
    <div className="h-56 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={chart} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="#f1f5f9" vertical={false} />
          <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} />
          <YAxis tick={{ fontSize: 11, fill: '#64748b' }} allowDecimals={false} width={32} />
          <Tooltip
            cursor={{ fill: '#fef2f2' }}
            contentStyle={{ fontSize: 12, borderRadius: 6 }}
            formatter={(v, _name, p) => {
              const sup = (p?.payload as { suppressed?: boolean } | undefined)?.suppressed;
              return [
                sup ? `${Number(v)} (少数のため目安)` : `${Number(v)}`,
                '観測回数',
              ];
            }}
          />
          <Bar dataKey="count" radius={[2, 2, 0, 0]}>
            {chart.map((d, i) => (
              <Cell key={i} fill={d.suppressed ? '#fca5a5' : '#dc2626'} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function AudienceGenderChart({ data }: { data: AudienceBuckets['byGender'] }) {
  const chart = data.map((d) => ({
    name: GENDER_LABEL[d.gender] ?? d.gender,
    value: d.count,
    color: GENDER_COLOR[d.gender] ?? '#9ca3af',
    suppressed: d.suppressed,
  }));
  return (
    <div className="h-56 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie
            data={chart}
            dataKey="value"
            nameKey="name"
            cx="50%"
            cy="50%"
            innerRadius={40}
            outerRadius={75}
            label={({ name, value }) => `${name} ${value}`}
            labelLine={false}
          >
            {chart.map((entry, i) => (
              <Cell key={i} fill={entry.color} opacity={entry.suppressed ? 0.4 : 1} />
            ))}
          </Pie>
          <Tooltip
            contentStyle={{ fontSize: 12, borderRadius: 6 }}
            formatter={(v, n, p) => {
              const sup = (p?.payload as { suppressed?: boolean } | undefined)?.suppressed;
              return [sup ? `${Number(v)} (少数のため目安)` : `${Number(v)}`, n as string];
            }}
          />
        </PieChart>
      </ResponsiveContainer>
    </div>
  );
}
