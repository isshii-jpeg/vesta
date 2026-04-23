// Campaign 配信スケジュール (day-parting) 評価
//
// scheduleJson 形式:
//   {
//     "daysOfWeek": [1,2,3,4,5],         // 0=日, 6=土。空 or undefined = 全曜日
//     "timeRanges": [
//       {"fromHour": 7, "toHour": 22}    // 7:00-22:00 (end exclusive)
//     ]                                   // 空 or undefined = 全時間
//   }
//
// 全フィールドが空 ({}) の場合は「常時 active」扱い。
// timeRange.fromHour > toHour なら overnight 扱い (例: 22-6 で 22:00-翌6:00)。

import { z } from 'zod';

const TimeRangeSchema = z.object({
  fromHour: z.number().int().min(0).max(23),
  toHour: z.number().int().min(0).max(24),
});

export const ScheduleSchema = z.object({
  daysOfWeek: z.array(z.number().int().min(0).max(6)).optional(),
  timeRanges: z.array(TimeRangeSchema).optional(),
});

export type Schedule = z.infer<typeof ScheduleSchema>;

export function parseSchedule(raw: unknown): Schedule {
  const r = ScheduleSchema.safeParse(raw ?? {});
  return r.success ? r.data : {};
}

export function isWithinSchedule(schedule: Schedule, now: Date = new Date()): boolean {
  // JST 換算
  const jst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const dow = jst.getUTCDay();
  const hour = jst.getUTCHours();

  if (schedule.daysOfWeek && schedule.daysOfWeek.length > 0) {
    if (!schedule.daysOfWeek.includes(dow)) return false;
  }
  if (schedule.timeRanges && schedule.timeRanges.length > 0) {
    const ok = schedule.timeRanges.some((tr) =>
      tr.fromHour <= tr.toHour
        ? hour >= tr.fromHour && hour < tr.toHour
        : hour >= tr.fromHour || hour < tr.toHour,
    );
    if (!ok) return false;
  }
  return true;
}

export function describeSchedule(schedule: Schedule): string {
  const dows = schedule.daysOfWeek;
  const trs = schedule.timeRanges;
  if ((!dows || dows.length === 0) && (!trs || trs.length === 0)) return '常時';
  const dayLabels = ['日', '月', '火', '水', '木', '金', '土'];
  const dayPart =
    dows && dows.length > 0 && dows.length < 7
      ? dows.map((d) => dayLabels[d]).join(',')
      : '毎日';
  const timePart =
    trs && trs.length > 0
      ? trs
          .map((t) => `${String(t.fromHour).padStart(2, '0')}:00-${String(t.toHour).padStart(2, '0')}:00`)
          .join(' / ')
      : '24時間';
  return `${dayPart} ${timePart}`;
}
