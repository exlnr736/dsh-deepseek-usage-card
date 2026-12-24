// Scheduling is pure calendar arithmetic; the service owns the single timer.

import {
  DEFAULT_OFFSET_MINUTES,
  HOUR_MS,
  addDays,
  dateKeyToMs,
  floorToHour,
  msToParts,
  pad2,
} from './time.js'

export const ALLOWED_INTERVAL_HOURS = Object.freeze([1, 2, 4, 6, 12, 24])
export const DEFAULT_INTERVAL_HOURS = 6
export const ANCHOR_HOUR = 1
export const MAX_TIMER_DELAY_MS = 2_147_000_000

export function normalizeIntervalHours(value) {
  const n = Number(value)
  return ALLOWED_INTERVAL_HOURS.includes(n) ? n : DEFAULT_INTERVAL_HOURS
}

/** Instants (ms) of every scheduled pull for one local calendar day. */
export function dueTimesForDay(dateKey, intervalHours = DEFAULT_INTERVAL_HOURS, offsetMinutes = DEFAULT_OFFSET_MINUTES) {
  const interval = normalizeIntervalHours(intervalHours)
  const dayStart = dateKeyToMs(dateKey, offsetMinutes)
  const times = []
  for (let minute = ANCHOR_HOUR * 60; minute < 24 * 60; minute += interval * 60) {
    times.push(dayStart + minute * 60_000)
  }
  return times
}

/** First scheduled instant strictly after nowMs. */
export function nextScheduledAt(nowMs, intervalHours = DEFAULT_INTERVAL_HOURS, offsetMinutes = DEFAULT_OFFSET_MINUTES) {
  const interval = normalizeIntervalHours(intervalHours)
  const today = msToParts(nowMs, offsetMinutes).date
  for (let offset = 0; offset <= 3; offset += 1) {
    const day = addDays(today, offset)
    for (const at of dueTimesForDay(day, interval, offsetMinutes)) {
      if (at > nowMs) return at
    }
  }
  // Unreachable for valid intervals, kept as a defensive fallback.
  return nowMs + interval * HOUR_MS
}

/** Most recent scheduled instant at or before nowMs. */
export function lastScheduledAt(nowMs, intervalHours = DEFAULT_INTERVAL_HOURS, offsetMinutes = DEFAULT_OFFSET_MINUTES) {
  const interval = normalizeIntervalHours(intervalHours)
  const today = msToParts(nowMs, offsetMinutes).date
  for (let offset = 0; offset >= -2; offset -= 1) {
    const day = addDays(today, offset)
    const times = dueTimesForDay(day, interval, offsetMinutes).filter((at) => at <= nowMs)
    if (times.length > 0) return times[times.length - 1]
  }
  return null
}

/**
 * Fetch cutoff (exclusive end) for a pull at `nowMs`: include the bucket for
 * the local hour currently in progress, so the latest partial data is visible.
 * It stays provisional and is re-fetched/overwritten by the next pull.
 * At 01:30 the cutoff is 02:00, so both 00:00-01:00 and the partial
 * 01:00-02:00 bucket are included.
 */
export function cutoffFor(nowMs, offsetMinutes = DEFAULT_OFFSET_MINUTES) {
  return floorToHour(nowMs, offsetMinutes) + HOUR_MS
}

/**
 * Latest safe boundary for a pull at `nowMs`: one hour behind the start of the
 * current hour. At 02:00 this is 01:00, so the 00:00-01:00 bucket is safe while
 * the just-finished 01:00-02:00 and in-progress 02:00-03:00 remain provisional.
 */
export function safeCutoffFor(nowMs, offsetMinutes = DEFAULT_OFFSET_MINUTES) {
  return floorToHour(nowMs - HOUR_MS, offsetMinutes)
}

export function describeSchedule(intervalHours, offsetMinutes = DEFAULT_OFFSET_MINUTES) {
  const date = '2000-01-03'
  return dueTimesForDay(date, intervalHours, offsetMinutes)
    .map((ms) => {
      const p = msToParts(ms, offsetMinutes)
      return `${pad2(p.hour)}:00`
    })
    .join(', ')
}

/** Difference in hours between two instants (for gap checks in tests/UI). */
export function hoursBetween(fromMs, toMs) {
  return (toMs - fromMs) / HOUR_MS
}
