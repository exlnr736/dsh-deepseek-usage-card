// Built-in DeepSeek pricing-period classification for peak/off-peak spend.
// Peak: Monday-Friday, not a Chinese statutory holiday, 09:00-12:00 or
// 14:00-18:00 Beijing time; all other hours are off-peak.
//
// This is a local reimplementation of the published pricing-period rule and
// does not import or depend on dsh-fenggu-time at runtime. Holiday ranges and
// official notice references are adapted from dsh-fenggu-time 0.1.2 (MIT),
// which curates them from the State Council notices listed below.

import { HOUR_MS, addDays, dateKeyToMs, dayOfWeek, msToParts } from './time.js'

export const PEAK_CALENDAR_VERSION = '2026.11.1'
export const PEAK_TIMEZONE_OFFSET_MINUTES = 480
export const PEAK_RANGES = Object.freeze([
  ['2026-01-01', '2026-01-03'],
  ['2026-02-15', '2026-02-23'],
  ['2026-04-04', '2026-04-06'],
  ['2026-05-01', '2026-05-05'],
  ['2026-06-19', '2026-06-21'],
  ['2026-09-25', '2026-09-27'],
  ['2026-10-01', '2026-10-07'],
  ['2027-01-01', '2027-01-03'],
  ['2027-02-05', '2027-02-13'],
  ['2027-04-03', '2027-04-05'],
  ['2027-05-01', '2027-05-05'],
  ['2027-06-09', '2027-06-09'],
  ['2027-09-15', '2027-09-15'],
  ['2027-10-01', '2027-10-07'],
])
export const PEAK_SOURCES = Object.freeze([
  'https://www.gov.cn/zhengce/zhengceku/202511/content_7047091.htm',
  'https://www.gov.cn/zhengce/content/202611/content_7085101.htm',
])

function holidayDays(ranges = PEAK_RANGES) {
  const days = new Set()
  for (const [from, to] of ranges) {
    let date = from
    let guard = 0
    while (date <= to && guard < 1000) {
      days.add(date)
      date = addDays(date, 1)
      guard += 1
    }
  }
  return days
}

export const PEAK_HOLIDAY_DAYS = holidayDays()

/** Replace the active holiday-day set in place for all callers of isPeakAtMs. */
export function setPeakHolidayRanges(ranges) {
  const days = holidayDays(ranges)
  PEAK_HOLIDAY_DAYS.clear()
  for (const day of days) PEAK_HOLIDAY_DAYS.add(day)
  return PEAK_HOLIDAY_DAYS
}

/**
 * Whether an instant falls in a peak-pricing period in Beijing time.
 * @param {number} ms epoch milliseconds
 * @param {Set<string>} holidays date keys that are statutory holidays
 */
export function isPeakAtMs(ms, holidays = PEAK_HOLIDAY_DAYS) {
  if (!Number.isFinite(ms)) return false
  const p = msToParts(ms, PEAK_TIMEZONE_OFFSET_MINUTES)
  const dow = dayOfWeek(p.date)
  if (dow === 0 || dow === 6) return false
  if (holidays.has(p.date)) return false
  const minutes = p.hour * 60 + p.minute
  return (minutes >= 9 * 60 && minutes < 12 * 60) || (minutes >= 14 * 60 && minutes < 18 * 60)
}

export { holidayDays, HOUR_MS, dateKeyToMs }
