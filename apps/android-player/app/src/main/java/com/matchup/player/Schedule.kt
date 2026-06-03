package com.matchup.player

import org.json.JSONObject
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZonedDateTime

// apps/web/lib/schedule.ts と同じ形式:
//   { "daysOfWeek": [0..6], "timeRanges": [{"fromHour":int,"toHour":int}] }
// 0=日, 6=土。空配列 / undefined = 全曜日 or 全時間。
data class Schedule(
    val daysOfWeek: Set<Int>?,
    val timeRanges: List<TimeRange>?,
) {
    data class TimeRange(val fromHour: Int, val toHour: Int)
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
        Schedule(dows, trs)
    } catch (_: Exception) {
        Schedule(null, null)
    }
}

// 0=日, 1=月, ..., 6=土
private fun dayOfWeekIndex(d: DayOfWeek): Int = d.value % 7

fun isAwakeAt(schedule: Schedule, now: ZonedDateTime): Boolean {
    val jstNow = now.withZoneSameInstant(JST)
    if (schedule.daysOfWeek != null) {
        if (dayOfWeekIndex(jstNow.dayOfWeek) !in schedule.daysOfWeek) return false
    }
    if (schedule.timeRanges != null) {
        val hour = jstNow.hour
        val ok = schedule.timeRanges.any { tr ->
            if (tr.fromHour <= tr.toHour) {
                hour in tr.fromHour until tr.toHour
            } else {
                hour >= tr.fromHour || hour < tr.toHour
            }
        }
        if (!ok) return false
    }
    return true
}

// 「次に awake 状態が反転する時刻」を返す。スケジュールが空なら null。
// 探索は分刻みではなく時刻境界 (各 timeRange の fromHour/toHour / 曜日の 00:00) のみで行う。
fun nextTransitionAt(schedule: Schedule, now: ZonedDateTime): ZonedDateTime? {
    if (schedule.daysOfWeek == null && schedule.timeRanges == null) return null
    val jstNow = now.withZoneSameInstant(JST)
    val currentlyAwake = isAwakeAt(schedule, jstNow)

    // 今日と未来 7 日分の候補境界時刻を生成 → 状態が反転する最初の境界を返す
    val candidates = mutableListOf<ZonedDateTime>()
    val today: LocalDate = jstNow.toLocalDate()
    for (dayOffset in 0..7) {
        val date = today.plusDays(dayOffset.toLong())
        // 候補時刻 = 各 timeRange の fromHour と toHour、および 00:00 (曜日切り替え用)
        val hours = mutableSetOf<Int>()
        hours.add(0)
        schedule.timeRanges?.forEach {
            hours.add(it.fromHour)
            hours.add(it.toHour)
        }
        hours.forEach { h ->
            val hh = if (h == 24) 0 else h
            val dateForBoundary = if (h == 24) date.plusDays(1) else date
            val candidate = ZonedDateTime.of(LocalDateTime.of(dateForBoundary, LocalTime.of(hh, 0)), JST)
            if (candidate.isAfter(jstNow)) candidates.add(candidate)
        }
    }
    candidates.sort()
    return candidates.firstOrNull { isAwakeAt(schedule, it) != currentlyAwake }
}
