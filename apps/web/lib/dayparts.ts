// 流す時間帯 (朝・昼〜夕方・夜) と掲載期間。
//
// 区分は全端末共通で、区切りの時刻は MatchUp だけが AppSetting 'dayparts' で変える。
//   朝       … 開店〜morningEndHour (既定 12:00)
//   昼〜夕方 … morningEndHour〜nightStartHour (既定 18:00)
//   夜       … nightStartHour〜閉店
// 開店・閉店は営業スケジュール (時間外は画面を消す) が決めるので、ここでは時刻だけで分ける。
//
// 素材 (PlaylistItem) は平日と土日で別々に時間帯を選べる。ALL (終日) の素材はいつでも流れ、
// 時間帯を選んだ素材はその時間帯にだけ流れる。今の時間帯の素材が無ければ「終日」の素材だけが
// 流れるので、画面が空になることはない (終日の素材も無ければ、全素材をそのまま流す)。
// MatchUp の枠 (InsertionAd.dayparts) も同じ区分を使う。
//
// DB に触らない純粋関数だけを置く (管理画面のクライアント側からも import する)。

import { z } from 'zod';

export const DAYPARTS = ['ALL', 'MORNING', 'DAY', 'NIGHT'] as const;
export type DaypartValue = (typeof DAYPARTS)[number];

export const DAYPART_LABEL: Record<DaypartValue, string> = {
  ALL: '終日',
  MORNING: '朝',
  DAY: '昼〜夕方',
  NIGHT: '夜',
};

export const DaypartSettingsSchema = z
  .object({
    morningEndHour: z.number().int().min(1).max(23).default(12),
    nightStartHour: z.number().int().min(1).max(23).default(18),
  })
  .refine((v) => v.morningEndHour < v.nightStartHour, {
    message: '朝の終わりは夜の始まりより前にしてください',
  });
export type DaypartSettings = z.infer<typeof DaypartSettingsSchema>;
export const DEFAULT_DAYPART_SETTINGS: DaypartSettings = { morningEndHour: 12, nightStartHour: 18 };

function jst(now: Date): Date {
  return new Date(now.getTime() + 9 * 60 * 60 * 1000);
}

// 土日か (日本時間)。祝日は平日として扱う
export function isWeekendJst(now: Date): boolean {
  const d = jst(now).getUTCDay();
  return d === 0 || d === 6;
}

export function currentDaypart(now: Date, s: DaypartSettings = DEFAULT_DAYPART_SETTINGS): Exclude<DaypartValue, 'ALL'> {
  const h = jst(now).getUTCHours();
  if (h < s.morningEndHour) return 'MORNING';
  if (h < s.nightStartHour) return 'DAY';
  return 'NIGHT';
}

export function describeDayparts(s: DaypartSettings = DEFAULT_DAYPART_SETTINGS): Record<Exclude<DaypartValue, 'ALL'>, string> {
  const hh = (h: number) => `${String(h).padStart(2, '0')}:00`;
  return {
    MORNING: `開店〜${hh(s.morningEndHour)}`,
    DAY: `${hh(s.morningEndHour)}〜${hh(s.nightStartHour)}`,
    NIGHT: `${hh(s.nightStartHour)}〜閉店`,
  };
}

export type ScheduledItem = {
  daypartWeekday: DaypartValue;
  daypartWeekend: DaypartValue;
  startAt: Date | null;
  endAt: Date | null;
};

// 掲載期間の内側か (startAt <= now < endAt)
export function inPublishWindow(it: Pick<ScheduledItem, 'startAt' | 'endAt'>, now: Date): boolean {
  if (it.startAt && now < it.startAt) return false;
  if (it.endAt && now >= it.endAt) return false;
  return true;
}

// 今流す素材に絞る。掲載期間の外は常に外す。時間帯は、今の時間帯の素材と終日の素材を流す。
// 時間帯で絞った結果が空なら、掲載期間内の素材をすべて流す (画面を空にしない)。
export function filterForNow<T extends ScheduledItem>(
  items: T[],
  now: Date,
  s: DaypartSettings = DEFAULT_DAYPART_SETTINGS,
): T[] {
  const live = items.filter((it) => inPublishWindow(it, now));
  const part = currentDaypart(now, s);
  const weekend = isWeekendJst(now);
  const matched = live.filter((it) => {
    const p = weekend ? it.daypartWeekend : it.daypartWeekday;
    return p === 'ALL' || p === part;
  });
  return matched.length > 0 ? matched : live;
}

// MatchUp の枠の素材が今の時間帯に合うか (空 = 終日)
export function daypartsMatch(dayparts: readonly DaypartValue[], now: Date, s: DaypartSettings = DEFAULT_DAYPART_SETTINGS): boolean {
  if (dayparts.length === 0 || dayparts.includes('ALL')) return true;
  return dayparts.includes(currentDaypart(now, s));
}

// 「日付」入力 (YYYY-MM-DD, 日本時間) を、その日の 00:00 JST の Date にする。
// 掲載終了日は「その日いっぱい流す」ので、終了は翌日 00:00 にして渡す (endOfDay)。
export function jstDateToDate(ymd: string, endOfDay = false): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + (endOfDay ? 1 : 0)) - 9 * 60 * 60 * 1000);
  return Number.isNaN(d.getTime()) ? null : d;
}

// Date を日本時間の YYYY-MM-DD に (endOfDay の値は前日に戻して表示する)
export function dateToJstYmd(d: Date | null, endOfDay = false): string {
  if (!d) return '';
  const j = jst(new Date(d.getTime() - (endOfDay ? 1 : 0)));
  return `${j.getUTCFullYear()}-${String(j.getUTCMonth() + 1).padStart(2, '0')}-${String(j.getUTCDate()).padStart(2, '0')}`;
}
