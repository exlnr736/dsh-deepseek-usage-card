// Local calendar helpers for a fixed UTC offset (minutes). Asia/Shanghai is +480.
// Beijing has no DST; using a fixed offset keeps day boundaries deterministic.

export const HOUR_MS = 3_600_000
export const DAY_MS = 86_400_000
export const DEFAULT_OFFSET_MINUTES = 480

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const MONTH_RE = /^(\d{4})-(\d{2})$/

export function pad2(value) {
  return String(value).padStart(2, '0')
}

export function isValidDateKey(value) {
  if (typeof value !== 'string') return false
  const match = DATE_RE.exec(value)
  if (match === null) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() + 1 === month &&
    date.getUTCDate() === day
  )
}

export function isValidMonthKey(value) {
  if (typeof value !== 'string' || !MONTH_RE.test(value)) return false
  const month = Number(value.slice(5, 7))
  return month >= 1 && month <= 12
}

export function monthKey(dateKey) {
  return String(dateKey).slice(0, 7)
}

export function dateKeyToMs(dateKey, offsetMinutes = DEFAULT_OFFSET_MINUTES) {
  const match = DATE_RE.exec(dateKey)
  if (match === null) throw new Error(`invalid date key: ${dateKey}`)
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) - offsetMinutes * 60_000
}

export function msToParts(ms, offsetMinutes = DEFAULT_OFFSET_MINUTES) {
  const date = new Date(ms + offsetMinutes * 60_000)
  const year = date.getUTCFullYear()
  const month = date.getUTCMonth() + 1
  const day = date.getUTCDate()
  return {
    year,
    month,
    day,
    hour: date.getUTCHours(),
    minute: date.getUTCMinutes(),
    second: date.getUTCSeconds(),
    date: `${year}-${pad2(month)}-${pad2(day)}`,
  }
}

export function msToDateKey(ms, offsetMinutes = DEFAULT_OFFSET_MINUTES) {
  return msToParts(ms, offsetMinutes).date
}

/** Add whole calendar days to a YYYY-MM-DD key. */
export function addDays(dateKey, days) {
  const match = DATE_RE.exec(dateKey)
  if (match === null) throw new Error(`invalid date key: ${dateKey}`)
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days))
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`
}

/** Add months, clamping to the first day. */
export function addMonths(dateKey, months) {
  const match = DATE_RE.exec(dateKey)
  if (match === null) throw new Error(`invalid date key: ${dateKey}`)
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1 + months, 1))
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`
}

/** 0 = Sunday ... 6 = Saturday. */
export function dayOfWeek(dateKey) {
  const match = DATE_RE.exec(dateKey)
  if (match === null) throw new Error(`invalid date key: ${dateKey}`)
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))).getUTCDay()
}

export function startOfWeek(dateKey, weekStart = 1) {
  const start = Number.isInteger(weekStart) && weekStart >= 0 && weekStart <= 6 ? weekStart : 1
  return addDays(dateKey, -((dayOfWeek(dateKey) - start + 7) % 7))
}

export function startOfMonth(dateKey) {
  return `${dateKey.slice(0, 7)}-01`
}

export function endOfMonth(dateKey) {
  return addDays(addMonths(startOfMonth(dateKey), 1), -1)
}

export function startOfQuarter(dateKey) {
  const year = Number(dateKey.slice(0, 4))
  const month = Number(dateKey.slice(5, 7))
  const startMonth = Math.floor((month - 1) / 3) * 3 + 1
  return `${year}-${pad2(startMonth)}-01`
}

export function endOfQuarter(dateKey) {
  return addDays(addMonths(startOfQuarter(dateKey), 3), -1)
}

export function startOfYear(dateKey) {
  return `${dateKey.slice(0, 4)}-01-01`
}

export function endOfYear(dateKey) {
  return `${dateKey.slice(0, 4)}-12-31`
}

/**
 * Calendar bounds (inclusive) for a period containing anchorDate.
 * type: day | week | month | quarter | year
 */
export function periodBounds(type, anchorDate, weekStart = 1) {
  switch (type) {
    case 'day':
      return { fromDate: anchorDate, toDate: anchorDate }
    case 'week': {
      const fromDate = startOfWeek(anchorDate, weekStart)
      return { fromDate, toDate: addDays(fromDate, 6) }
    }
    case 'month':
      return { fromDate: startOfMonth(anchorDate), toDate: endOfMonth(anchorDate) }
    case 'quarter':
      return { fromDate: startOfQuarter(anchorDate), toDate: endOfQuarter(anchorDate) }
    case 'year':
      return { fromDate: startOfYear(anchorDate), toDate: endOfYear(anchorDate) }
    default:
      throw new Error(`unknown period type: ${type}`)
  }
}

/** Full calendar bounds (inclusive) of the period immediately before the one starting at fromDate. */
export function previousPeriodBounds(type, fromDate, weekStart = 1) {
  switch (type) {
    case 'day': {
      const date = addDays(fromDate, -1)
      return { fromDate: date, toDate: date }
    }
    case 'week': {
      const start = addDays(fromDate, -7)
      return { fromDate: start, toDate: addDays(start, 6) }
    }
    case 'month': {
      const start = addMonths(startOfMonth(fromDate), -1)
      return { fromDate: start, toDate: endOfMonth(start) }
    }
    case 'quarter': {
      const start = addMonths(startOfQuarter(fromDate), -3)
      return { fromDate: start, toDate: endOfQuarter(start) }
    }
    case 'year': {
      const year = Number(fromDate.slice(0, 4)) - 1
      return { fromDate: `${year}-01-01`, toDate: `${year}-12-31` }
    }
    default:
      throw new Error(`unknown period type: ${type}`)
  }
}

export function daysInclusive(fromDate, toDate) {
  const result = []
  if (fromDate > toDate) return result
  let key = fromDate
  let guard = 0
  while (key <= toDate && guard < 100_000) {
    result.push(key)
    key = addDays(key, 1)
    guard += 1
  }
  return result
}

export function monthsBetween(fromDate, toDate) {
  const result = []
  if (fromDate > toDate) return result
  let key = startOfMonth(fromDate)
  const last = startOfMonth(toDate)
  let guard = 0
  while (key <= last && guard < 10_000) {
    result.push(monthKey(key))
    key = addMonths(key, 1)
    guard += 1
  }
  return result
}

/** Floor an instant to the start of its local hour. */
export function floorToHour(ms, offsetMinutes = DEFAULT_OFFSET_MINUTES) {
  const parts = msToParts(ms, offsetMinutes)
  const hourStart = dateKeyToMs(parts.date, offsetMinutes) + parts.hour * HOUR_MS
  return hourStart
}

/** Whole hours elapsed in a local day before `ms`, clamped to [0, 24]. */
export function hoursElapsedInDay(ms, dateKey, offsetMinutes = DEFAULT_OFFSET_MINUTES) {
  const start = dateKeyToMs(dateKey, offsetMinutes)
  return Math.max(0, Math.min(24, Math.floor((ms - start) / HOUR_MS)))
}

export function formatDateTime(ms, offsetMinutes = DEFAULT_OFFSET_MINUTES) {
  if (!Number.isFinite(ms)) return 'N/A'
  const p = msToParts(ms, offsetMinutes)
  return `${p.date} ${pad2(p.hour)}:${pad2(p.minute)}`
}

export function formatClock(ms, offsetMinutes = DEFAULT_OFFSET_MINUTES) {
  if (!Number.isFinite(ms)) return 'N/A'
  const p = msToParts(ms, offsetMinutes)
  return `${pad2(p.hour)}:${pad2(p.minute)}`
}

export const PERIOD_LABELS = Object.freeze({
  day: '今日',
  week: '本周',
  month: '本月',
  quarter: '本季度',
  year: '今年',
})
