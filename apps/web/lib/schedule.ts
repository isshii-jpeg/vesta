// Campaign 配信スケジュール (day-parting) 評価
//
// scheduleJson 形式 (新: 曜日ごとに時間帯を設定できる rules 形式):
//   {
//     "rules": [
//       {"daysOfWeek": [1,2,3,4,5], "fromHour": 9, "toHour": 22},  // 平日 9:00-22:00
//       {"daysOfWeek": [6],         "fromHour": 9, "toHour": 18}   // 土曜 9:00-18:00
//     ]                                   // rules に無い曜日は休業
//   }
//
// 旧形式 (全曜日共通の時間帯) も後方互換で読める:
//   {
//     "daysOfWeek": [1,2,3,4,5],         // 0=日, 6=土。空 or undefined = 全曜日
//     "timeRanges": [
//       {"fromHour": 7, "toHour": 22}    // 7:00-22:00 (end exclusive)
//     ]                                   // 空 or undefined = 全時間
//   }
//
// rules があれば rules を優先し、旧フィールドは無視する。
// 全フィールドが空 ({}) の場合は「常時 active」扱い。
// fromHour > toHour なら overnight 扱い (例: 22-6 で 22:00-翌6:00)。

import { z } from 'zod';

const TimeRangeSchema = z.object({
  fromHour: z.number().int().min(0).max(23),
  toHour: z.number().int().min(0).max(24),
});

const RuleSchema = z.object({
  daysOfWeek: z.array(z.number().int().min(0).max(6)).min(1),
  fromHour: z.number().int().min(0).max(23),
  toHour: z.number().int().min(0).max(24),
});

export const ScheduleSchema = z.object({
  daysOfWeek: z.array(z.number().int().min(0).max(6)).optional(),
  timeRanges: z.array(TimeRangeSchema).optional(),
  rules: z.array(RuleSchema).optional(),
});

export type Schedule = z.infer<typeof ScheduleSchema>;
export type ScheduleRule = z.infer<typeof RuleSchema>;

export function parseSchedule(raw: unknown): Schedule {
  const r = ScheduleSchema.safeParse(raw ?? {});
  return r.success ? r.data : {};
}

function hourInRange(hour: number, fromHour: number, toHour: number): boolean {
  return fromHour <= toHour
    ? hour >= fromHour && hour < toHour
    : hour >= fromHour || hour < toHour;
}

export function isWithinSchedule(schedule: Schedule, now: Date = new Date()): boolean {
  // JST 換算
  const jst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const dow = jst.getUTCDay();
  const hour = jst.getUTCHours();

  // 新形式: rules があればそれだけで判定 (マッチする rule が無い曜日は休業)
  if (schedule.rules && schedule.rules.length > 0) {
    return schedule.rules.some(
      (r) => r.daysOfWeek.includes(dow) && hourInRange(hour, r.fromHour, r.toHour),
    );
  }

  if (schedule.daysOfWeek && schedule.daysOfWeek.length > 0) {
    if (!schedule.daysOfWeek.includes(dow)) return false;
  }
  if (schedule.timeRanges && schedule.timeRanges.length > 0) {
    const ok = schedule.timeRanges.some((tr) => hourInRange(hour, tr.fromHour, tr.toHour));
    if (!ok) return false;
  }
  return true;
}

const DAY_LABELS = ['日', '月', '火', '水', '木', '金', '土'];

function formatRange(fromHour: number, toHour: number): string {
  return `${String(fromHour).padStart(2, '0')}:00-${String(toHour).padStart(2, '0')}:00`;
}

export function describeSchedule(schedule: Schedule): string {
  if (schedule.rules && schedule.rules.length > 0) {
    return schedule.rules
      .map((r) => {
        const dayPart =
          r.daysOfWeek.length === 7
            ? '毎日'
            : [...r.daysOfWeek].sort((a, b) => a - b).map((d) => DAY_LABELS[d]).join(',');
        return `${dayPart} ${formatRange(r.fromHour, r.toHour)}`;
      })
      .join(' / ');
  }
  const dows = schedule.daysOfWeek;
  const trs = schedule.timeRanges;
  if ((!dows || dows.length === 0) && (!trs || trs.length === 0)) return '常時';
  const dayPart =
    dows && dows.length > 0 && dows.length < 7
      ? dows.map((d) => DAY_LABELS[d]).join(',')
      : '毎日';
  const timePart =
    trs && trs.length > 0 ? trs.map((t) => formatRange(t.fromHour, t.toHour)).join(' / ') : '24時間';
  return `${dayPart} ${timePart}`;
}

// 管理 UI の曜日別フォーム用: 曜日 (0-6) ごとの営業時間を返す。
// 戻り値: 各曜日について { active, fromHour, toHour } (inactive の曜日はデフォルト値)。
export function scheduleToPerDay(
  schedule: Schedule,
): { active: boolean; fromHour: number; toHour: number }[] {
  const defaults = { fromHour: 9, toHour: 22 };
  return Array.from({ length: 7 }, (_, dow) => {
    if (schedule.rules && schedule.rules.length > 0) {
      const rule = schedule.rules.find((r) => r.daysOfWeek.includes(dow));
      return rule
        ? { active: true, fromHour: rule.fromHour, toHour: rule.toHour }
        : { active: false, ...defaults };
    }
    // 旧形式 / 空: daysOfWeek に含まれる (または未指定 = 全曜日) なら active、
    // 時間は timeRanges[0] (無ければ 0-24 = 終日)
    const dayActive =
      !schedule.daysOfWeek || schedule.daysOfWeek.length === 0 || schedule.daysOfWeek.includes(dow);
    const tr = schedule.timeRanges?.[0];
    return {
      active: dayActive,
      fromHour: tr?.fromHour ?? (isEmptySchedule(schedule) ? defaults.fromHour : 0),
      toHour: tr?.toHour ?? (isEmptySchedule(schedule) ? defaults.toHour : 24),
    };
  });
}

export function isEmptySchedule(schedule: Schedule): boolean {
  return (
    (!schedule.rules || schedule.rules.length === 0) &&
    (!schedule.daysOfWeek || schedule.daysOfWeek.length === 0) &&
    (!schedule.timeRanges || schedule.timeRanges.length === 0)
  );
}

// 曜日ごとの入力 (active/from/to × 7) を rules 形式に圧縮する。
// 同じ時間帯の曜日は 1 つの rule にまとめる。全曜日 active + 全部同じ時間なら
// その 1 rule。1 日も active が無ければ空 rules (= 常に休業) を返す。
export function perDayToRules(
  perDay: { active: boolean; fromHour: number; toHour: number }[],
): ScheduleRule[] {
  const byRange = new Map<string, number[]>();
  perDay.forEach((d, dow) => {
    if (!d.active) return;
    const key = `${d.fromHour}-${d.toHour}`;
    const arr = byRange.get(key) ?? [];
    arr.push(dow);
    byRange.set(key, arr);
  });
  return Array.from(byRange.entries()).map(([key, days]) => {
    const [fromHour, toHour] = key.split('-').map(Number);
    return { daysOfWeek: days, fromHour: fromHour!, toHour: toHour! };
  });
}
