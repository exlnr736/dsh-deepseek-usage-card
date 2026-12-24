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
export const SAFETY_LAG_MS = HOUR_MS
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
 * Watermark cutoff for a pull at `nowMs`: one safety hour behind, then floored
 * to a complete local hour. At 18:03 the covered range ends at 17:00, so the
 * 16:00-17:00 bucket is included and 17:00-18:00 is not.
 */
export function cutoffFor(nowMs, offsetMinutes = DEFAULT_OFFSET_MINUTES) {
  return floorToHour(nowMs - SAFETY_LAG_MS, offsetMinutes)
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
