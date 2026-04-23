'use client';

import { useMemo, useState } from 'react';
import type { Schedule } from '@/lib/schedule';

const DOW = ['日', '月', '火', '水', '木', '金', '土'];

export function ScheduleEditor({ initial }: { initial: Schedule }) {
  const [allDays, setAllDays] = useState(
    !initial.daysOfWeek || initial.daysOfWeek.length === 0,
  );
  const [days, setDays] = useState<Set<number>>(
    new Set(initial.daysOfWeek ?? [0, 1, 2, 3, 4, 5, 6]),
  );

  const [allHours, setAllHours] = useState(
    !initial.timeRanges || initial.timeRanges.length === 0,
  );
  const [fromHour, setFromHour] = useState(initial.timeRanges?.[0]?.fromHour ?? 9);
  const [toHour, setToHour] = useState(initial.timeRanges?.[0]?.toHour ?? 21);

  const json = useMemo(() => {
    const out: Schedule = {};
    if (!allDays) out.daysOfWeek = [...days].sort((a, b) => a - b);
    if (!allHours) out.timeRanges = [{ fromHour, toHour }];
    return JSON.stringify(out);
  }, [allDays, allHours, days, fromHour, toHour]);

  return (
    <div className="space-y-3 rounded border border-neutral-200 bg-neutral-50 p-3">
      <div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={allDays}
            onChange={(e) => setAllDays(e.target.checked)}
          />
          毎日
        </label>
        {!allDays && (
          <div className="mt-2 flex flex-wrap gap-1">
            {DOW.map((d, i) => (
              <button
                key={i}
                type="button"
                onClick={() =>
                  setDays((prev) => {
                    const next = new Set(prev);
                    if (next.has(i)) next.delete(i);
                    else next.add(i);
                    return next;
                  })
                }
                className={`rounded px-3 py-1 text-sm ${
                  days.has(i)
                    ? 'bg-brand-600 text-white'
                    : 'border border-neutral-300 bg-white text-neutral-700'
                }`}
              >
                {d}
              </button>
            ))}
          </div>
        )}
      </div>

      <div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={allHours}
            onChange={(e) => setAllHours(e.target.checked)}
          />
          24時間
        </label>
        {!allHours && (
          <div className="mt-2 flex items-center gap-2 text-sm">
            <select
              value={fromHour}
              onChange={(e) => setFromHour(Number(e.target.value))}
              className="rounded border border-neutral-300 px-2 py-1"
            >
              {Array.from({ length: 24 }, (_, h) => (
                <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>
              ))}
            </select>
            <span>〜</span>
            <select
              value={toHour}
              onChange={(e) => setToHour(Number(e.target.value))}
              className="rounded border border-neutral-300 px-2 py-1"
            >
              {Array.from({ length: 25 }, (_, h) => (
                <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>
              ))}
            </select>
            <span className="text-xs text-neutral-500">
              {fromHour > toHour ? '(翌日まで)' : ''}
            </span>
          </div>
        )}
      </div>

      <input type="hidden" name="scheduleJson" value={json} />
      <p className="text-xs text-neutral-500">
        プレビュー: <code className="text-neutral-700">{json}</code>
      </p>
    </div>
  );
}
