package com.matchup.player

import org.json.JSONObject
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZonedDateTime

// apps/web/lib/schedule.ts と同じ形式:
//   新: { "rules": [{"daysOfWeek":[0..6], "fromHour":int, "toHour":int, "fromMinute"?:int, "toMinute"?:int}] }
//       (rules があれば優先。マッチする rule が無い曜日は休止。分は省略 = 0 分)
//   旧: { "daysOfWeek": [0..6], "timeRanges": [{"fromHour":int,"toHour":int}] }
// 0=日, 6=土。空配列 / undefined = 全曜日 or 全時間。
data class Schedule(
    val daysOfWeek: Set<Int>?,
    val timeRanges: List<TimeRange>?,
    val rules: List<Rule>? = null,
) {
    data class TimeRange(val fromHour: Int, val toHour: Int)
    data class Rule(
        val daysOfWeek: Set<Int>,
        val fromHour: Int,
        val toHour: Int,
        val fromMinute: Int = 0,
        val toMinute: Int = 0,
    ) {
        val fromMinuteOfDay: Int get() = fromHour * 60 + fromMinute
        val toMinuteOfDay: Int get() = toHour * 60 + toMinute
    }
}

private val JST: ZoneId = ZoneId.of("Asia/Tokyo")

fun parseSchedule(json: String): Schedule {
    return try {
        val obj = JSONObject(json)
        val dows: Set<Int>? = obj.optJSONArray("daysOfWeek")?.let { arr ->
            (0 until arr.length()).mapNotNull { i ->
                val n = arr.optInt(i, -1)
                if (n in 0..6) n else null
            }.toSet().takeIf { it.isNotEmpty() }
        }
        val trs: List<Schedule.TimeRange>? = obj.optJSONArray("timeRanges")?.let { arr ->
            (0 until arr.length()).mapNotNull { i ->
                arr.optJSONObject(i)?.let { tr ->
                    val from = tr.optInt("fromHour", -1)
                    val to = tr.optInt("toHour", -1)
                    if (from in 0..23 && to in 0..24) Schedule.TimeRange(from, to) else null
                }
            }.takeIf { it.isNotEmpty() }
        }
        val rules: List<Schedule.Rule>? = obj.optJSONArray("rules")?.let { arr ->
            (0 until arr.length()).mapNotNull { i ->
                arr.optJSONObject(i)?.let { r ->
                    val days = r.optJSONArray("daysOfWeek")?.let { dArr ->
                        (0 until dArr.length()).mapNotNull { j ->
                            val n = dArr.optInt(j, -1)
                            if (n in 0..6) n else null
                        }.toSet()
                    } ?: emptySet()
                    val from = r.optInt("fromHour", -1)
                    val to = r.optInt("toHour", -1)
                    // 分を読み落とすと「21:30 まで」が 21:00 で休止に入ってしまう
                    val fromMin = r.optInt("fromMinute", 0).coerceIn(0, 59)
                    val toMin = r.optInt("toMinute", 0).coerceIn(0, 59)
                    if (days.isNotEmpty() && from in 0..23 && to in 0..24) {
                        Schedule.Rule(days, from, to, fromMin, if (to == 24) 0 else toMin)
                    } else null
                }
            }.takeIf { it.isNotEmpty() }
        }
        Schedule(dows, trs, rules)
    } catch (_: Exception) {
        Schedule(null, null)
    }
}

// apps/web/lib/schedule.ts の minuteInRange と同じ: [from, to)。from > to は日付またぎ
private fun minuteInRange(minute: Int, from: Int, to: Int): Boolean =
    if (from <= to) minute in from until to
    else minute >= from || minute < to

// 0=日, 1=月, ..., 6=土
private fun dayOfWeekIndex(d: DayOfWeek): Int = d.value % 7

fun isAwakeAt(schedule: Schedule, now: ZonedDateTime): Boolean {
    val jstNow = now.withZoneSameInstant(JST)
    val dow = dayOfWeekIndex(jstNow.dayOfWeek)
    val minuteOfDay = jstNow.hour * 60 + jstNow.minute

    // 新形式: rules があればそれだけで判定 (マッチする rule が無い曜日は休止)
    if (schedule.rules != null) {
        return schedule.rules.any { r ->
            dow in r.daysOfWeek && minuteInRange(minuteOfDay, r.fromMinuteOfDay, r.toMinuteOfDay)
        }
    }

    if (schedule.daysOfWeek != null) {
        if (dow !in schedule.daysOfWeek) return false
    }
    if (schedule.timeRanges != null) {
        val ok = schedule.timeRanges.any { tr -> minuteInRange(minuteOfDay, tr.fromHour * 60, tr.toHour * 60) }
        if (!ok) return false
    }
    return true
}

// 「次に awake 状態が反転する時刻」を返す。スケジュールが空なら null。
// 探索は分刻みではなく境界 (各 rule/timeRange の開始・終了時刻 / 曜日の 00:00) のみで行う。
fun nextTransitionAt(schedule: Schedule, now: ZonedDateTime): ZonedDateTime? {
    if (schedule.daysOfWeek == null && schedule.timeRanges == null && schedule.rules == null) return null
    val jstNow = now.withZoneSameInstant(JST)
    val currentlyAwake = isAwakeAt(schedule, jstNow)

    // 今日と未来 7 日分の候補境界時刻を生成 → 状態が反転する最初の境界を返す
    val candidates = mutableListOf<ZonedDateTime>()
    val today: LocalDate = jstNow.toLocalDate()
    for (dayOffset in 0..7) {
        val date = today.plusDays(dayOffset.toLong())
        // 候補 = 各 timeRange / rule の開始・終了 (0:00 からの分)、および 00:00 (曜日切り替え用)
        val minutes = mutableSetOf<Int>()
        minutes.add(0)
        schedule.timeRanges?.forEach {
            minutes.add(it.fromHour * 60)
            minutes.add(it.toHour * 60)
        }
        schedule.rules?.forEach {
            minutes.add(it.fromMinuteOfDay)
            minutes.add(it.toMinuteOfDay)
        }
        minutes.forEach { m ->
            val dateForBoundary = if (m >= 24 * 60) date.plusDays(1) else date
            val mm = m % (24 * 60)
            val candidate = ZonedDateTime.of(LocalDateTime.of(dateForBoundary, LocalTime.of(mm / 60, mm % 60)), JST)
            if (candidate.isAfter(jstNow)) candidates.add(candidate)
        }
    }
    candidates.sort()
    return candidates.firstOrNull { isAwakeAt(schedule, it) != currentlyAwake }
}
