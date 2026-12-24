// Pure aggregation over hourly records with daily fallback and explicit coverage.

import {
  DAY_MS,
  DEFAULT_OFFSET_MINUTES,
  HOUR_MS,
  addDays,
  addMonths,
  dateKeyToMs,
  daysInclusive,
  hoursElapsedInDay,
  isValidDateKey,
  msToParts,
  monthKey,
  startOfMonth,
} from './time.js'
import { isPeakAtMs } from './peak.js'

const RAW_KEYS = ['a', 'b', 'c', 'd', 'Q', 'R', 'Rhigh', 'Rlow']

export function recordKey(record) {
  const hourPart =
    record.hour === null || record.hour === undefined ? 'D' : `H${String(record.hour).padStart(2, '0')}`
  return `${record.date}|${hourPart}`
}

export function emptyTotals() {
  return { a: null, b: null, c: null, d: null, Q: null, R: null, Rhigh: null, Rlow: null }
}

function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) && n >= 0 ? n : null
}

/** A record that carries no usage at all; Q=0 records are never persisted. */
export function isZeroRecord(record) {
  if (!record || typeof record !== 'object') return true
  const q = numberOrNull(record.Q)
  if (q === 0) return true
  return (
    (numberOrNull(record.a) ?? 0) === 0 &&
    (numberOrNull(record.b) ?? 0) === 0 &&
    (numberOrNull(record.c) ?? 0) === 0 &&
    (numberOrNull(record.R) ?? 0) === 0 &&
    (numberOrNull(record.Rhigh) ?? 0) === 0 &&
    (numberOrNull(record.Rlow) ?? 0) === 0
  )
}

/** Sum covered cells into a totals object. Missing raw fields stay null (N/A), not 0. */
function sumCells(cells) {
  const totals = emptyTotals()
  let hasCovered = false
  let knownQ = true
  let knownR = true
  let knownPV = true
  let hasAnyNonZero = false

  for (const cell of cells) {
    if (!cell.covered) continue
    hasCovered = true
    const rec = cell.record
    if (!rec) {
      // Known zero: no bucket existed for a covered slot.
      for (const key of RAW_KEYS) totals[key] = totals[key] ?? 0
      continue
    }
    const a = numberOrNull(rec.a) ?? 0
    const b = numberOrNull(rec.b) ?? 0
    const c = numberOrNull(rec.c) ?? 0
    const d = numberOrNull(rec.d) ?? a + b + c
    const r = numberOrNull(rec.R)
    const q = numberOrNull(rec.Q)
    const rh = numberOrNull(rec.Rhigh)
    const rl = numberOrNull(rec.Rlow)
    totals.a = (totals.a ?? 0) + a
    totals.b = (totals.b ?? 0) + b
    totals.c = (totals.c ?? 0) + c
    totals.d = (totals.d ?? 0) + d
    if (q === null) knownQ = false
    else totals.Q = (totals.Q ?? 0) + q
    if (r === null) knownR = false
    else totals.R = (totals.R ?? 0) + r
    // Peak/off-peak spend: prefer explicit imported Rhigh/Rlow. Otherwise
    // derive it only for an hourly record with a usable cost, using the
    // built-in Beijing pricing-period rule. Daily-only fallback cells have no
    // hourly split and therefore make peak/valley unavailable for the range.
    let pvHigh = null
    let pvLow = null
    if (rh !== null && rl !== null) {
      pvHigh = rh
      pvLow = rl
    } else if (cell.hour !== null && r !== null && typeof cell.peak === 'boolean') {
      pvHigh = cell.peak ? r : 0
      pvLow = cell.peak ? 0 : r
    }
    if (pvHigh === null || pvLow === null) knownPV = false
    else {
      totals.Rhigh = (totals.Rhigh ?? 0) + pvHigh
      totals.Rlow = (totals.Rlow ?? 0) + pvLow
    }
    if (a + b + c + (r ?? 0) + (q ?? 0) > 0) hasAnyNonZero = true
  }

  if (!hasCovered) return emptyTotals()
  if (!knownQ) totals.Q = null
  if (!knownR) totals.R = null
  if (!hasAnyNonZero) {
    totals.Rhigh = null
    totals.Rlow = null
  } else if (!knownPV) {
    totals.Rhigh = null
    totals.Rlow = null
  }
  return totals
}

function normalizeCoverage(coverage) {
  const daily = Array.isArray(coverage?.daily) ? coverage.daily : []
  const hourly = Array.isArray(coverage?.hourly) ? coverage.hourly : []
  return { daily, hourly }
}

function hourlyHoursForDate(hourlyCoverage, date) {
  const hours = new Set()
  for (const entry of hourlyCoverage) {
    if (!entry || entry.date !== date) continue
    const from = Number(entry.fromHour)
    const to = Number(entry.toHour)
    if (!Number.isInteger(from) || !Number.isInteger(to) || from > to || from < 0 || to > 23) continue
    for (let h = from; h <= to; h += 1) hours.add(h)
  }
  return hours
}

function dailyCovered(dailyCoverage, date) {
  return dailyCoverage.some((entry) => entry && entry.fromDate <= date && date <= entry.toDate)
}

/**
 * Aggregate records in an inclusive date range, observing the watermark.
 * - Dates after the watermark date are not elapsed and are not expected.
 * - A full elapsed day uses complete hourly coverage first, else daily coverage.
 * - The watermark date (if within range) uses hourly coverage up to the watermark hour.
 * - Missing coverage creates a gap cell; it is never silently counted as zero.
 */
export function aggregateRange({ records, coverage, fromDate, toDate, watermarkMs, offsetMinutes = DEFAULT_OFFSET_MINUTES }) {
  if (!isValidDateKey(fromDate) || !isValidDateKey(toDate) || fromDate > toDate) {
    throw new Error('invalid aggregate date range')
  }
  const cov = normalizeCoverage(coverage)
  const hourlyMap = new Map()
  const dailyMap = new Map()
  for (const rec of Array.isArray(records) ? records : []) {
    if (!rec || !isValidDateKey(rec.date)) continue
    if (rec.hour === null || rec.hour === undefined) dailyMap.set(rec.date, rec)
    else hourlyMap.set(`${rec.date}|${rec.hour}`, rec)
  }

  const hasWatermark = Number.isFinite(watermarkMs)
  const watermarkParts = hasWatermark ? msToParts(watermarkMs, offsetMinutes) : null
  const watermarkDate = watermarkParts?.date ?? null
  const days = []
  let expectedCells = 0
  let coveredCells = 0

  for (const date of daysInclusive(fromDate, toDate)) {
    if (watermarkDate === null || date > watermarkDate) break
    const isWatermarkDay = date === watermarkDate
    const started = dateKeyToMs(date, offsetMinutes)
    const elapsedHours = isWatermarkDay
      ? hoursElapsedInDay(watermarkMs, date, offsetMinutes)
      : 24
    if (isWatermarkDay && elapsedHours === 0) break

    const hourlySet = hourlyHoursForDate(cov.hourly, date)
    const hourlyFull = hourlySet.size === 24
    let cells = []
    let source = 'none'

    if (!isWatermarkDay && hourlyFull) {
      source = 'hourly'
      expectedCells += 1
      for (let hour = 0; hour < 24; hour += 1) {
        const record = hourlyMap.get(`${date}|${hour}`) ?? null
        cells.push({
          date,
          hour,
          covered: true,
          record,
          peak: isPeakAtMs(dateKeyToMs(date, offsetMinutes) + hour * HOUR_MS),
        })
      }
      coveredCells += 1
    } else if (!isWatermarkDay && dailyCovered(cov.daily, date)) {
      source = 'daily'
      expectedCells += 1
      const record = dailyMap.get(date) ?? null
      cells = [{ date, hour: null, covered: true, record }]
      coveredCells += 1
    } else if (isWatermarkDay) {
      for (let hour = 0; hour < elapsedHours; hour += 1) {
        expectedCells += 1
        const covered = hourlySet.has(hour)
        if (covered) coveredCells += 1
        cells.push({
          date,
          hour,
          covered,
          record: covered ? hourlyMap.get(`${date}|${hour}`) ?? null : null,
          peak: isPeakAtMs(dateKeyToMs(date, offsetMinutes) + hour * HOUR_MS),
        })
      }
      source = cells.some((cell) => cell.covered) ? 'hourly' : 'none'
    } else {
      // A full past day with no usable coverage: one missing day cell.
      expectedCells += 1
      cells = [{ date, hour: null, covered: false, record: null }]
    }

    const coveredOnly = cells.filter((cell) => cell.covered)
    const totals = sumCells(cells)
    const dayComplete = cells.length > 0 && cells.every((cell) => cell.covered)
    days.push({
      date,
      source,
      complete: dayComplete,
      hasData: coveredOnly.length > 0,
      coveredCells: coveredOnly.length,
      expectedCells: cells.length,
      totals,
      cells,
    })
  }

  const flatCells = days.flatMap((day) => day.cells)
  const totals = sumCells(flatCells)
  return {
    fromDate,
    toDate,
    throughDate: watermarkDate,
    totals,
    hasData: coveredCells > 0,
    complete: coveredCells === expectedCells,
    expectedCells,
    coveredCells,
    days,
  }
}

/** Merge coverage additions into an existing coverage object. Pure; returns a new object. */
export function mergeCoverage(existing, additions) {
  const base = normalizeCoverage(existing)
  const add = normalizeCoverage(additions)
  const daily = [...base.daily.map((x) => ({ ...x }))]
  for (const incoming of add.daily) {
    if (!incoming) continue
    daily.push({ ...incoming })
  }
  daily.sort((x, y) => (x.fromDate < y.fromDate ? -1 : x.fromDate > y.fromDate ? 1 : 0))
  const mergedDaily = []
  for (const entry of daily) {
    const last = mergedDaily[mergedDaily.length - 1]
    if (last && entry.fromDate <= addDays(last.toDate, 1)) {
      if (entry.toDate > last.toDate) last.toDate = entry.toDate
      if ((entry.pulledAt ?? 0) > (last.pulledAt ?? 0)) last.pulledAt = entry.pulledAt
    } else {
      mergedDaily.push({ ...entry })
    }
  }

  const byDate = new Map()
  const pulledByDate = new Map()
  for (const entry of [...base.hourly, ...add.hourly]) {
    if (!entry || !entry.date) continue
    if (!byDate.has(entry.date)) byDate.set(entry.date, new Set())
    const set = byDate.get(entry.date)
    const from = Number(entry.fromHour)
    const to = Number(entry.toHour)
    if (!Number.isInteger(from) || !Number.isInteger(to) || from > to || from < 0 || to > 23) continue
    for (let h = from; h <= to; h += 1) set.add(h)
    const pulled = Number(entry.pulledAt) || 0
    pulledByDate.set(entry.date, Math.max(pulledByDate.get(entry.date) ?? 0, pulled))
  }
  const mergedHourly = []
  for (const date of [...byDate.keys()].sort()) {
    const hours = [...byDate.get(date)].sort((a, b) => a - b)
    let start = null
    let prev = null
    for (const hour of hours) {
      if (start === null) {
        start = hour
        prev = hour
      } else if (hour === prev + 1) {
        prev = hour
      } else {
        mergedHourly.push({ date, fromHour: start, toHour: prev, pulledAt: pulledByDate.get(date) ?? 0 })
        start = hour
        prev = hour
      }
    }
    if (start !== null) {
      mergedHourly.push({ date, fromHour: start, toHour: prev, pulledAt: pulledByDate.get(date) ?? 0 })
    }
  }
  return { daily: mergedDaily, hourly: mergedHourly }
}

/** Remove a whole-date range from coverage (used by deletion). */
export function deleteCoverageRange(coverage, fromDate, toDate) {
  const cov = normalizeCoverage(coverage)
  const daily = []
  for (const entry of cov.daily) {
    if (!entry || entry.toDate < fromDate || entry.fromDate > toDate) {
      daily.push({ ...entry })
      continue
    }
    if (entry.fromDate < fromDate) daily.push({ ...entry, toDate: addDays(fromDate, -1) })
    if (entry.toDate > toDate) daily.push({ ...entry, fromDate: addDays(toDate, 1) })
  }
  const hourly = cov.hourly
    .filter((entry) => entry && !(entry.date >= fromDate && entry.date <= toDate))
    .map((entry) => ({ ...entry }))
  return { daily, hourly }
}

/** Whether a date is fully covered by hourly or daily data. */
export function dateCoverage(coverage, date) {
  const cov = normalizeCoverage(coverage)
  const hours = hourlyHoursForDate(cov.hourly, date)
  if (hours.size === 24) return { complete: true, source: 'hourly' }
  if (dailyCovered(cov.daily, date)) return { complete: true, source: 'daily' }
  return { complete: false, source: 'none', hours: hours.size }
}

/** Latest daily-covered date across a coverage object, or null. */
export function latestDailyCovered(coverage) {
  let latest = null
  for (const entry of normalizeCoverage(coverage).daily) {
    if (entry && (latest === null || entry.toDate > latest)) latest = entry.toDate
  }
  return latest
}

/**
 * Latest instant fully covered by stored coverage (either daily or hourly).
 * Used only when there is no persisted pull watermark (e.g. after importing a
 * backup or copying month files), so cached/imported data is still visible.
 */
export function latestCoverageWatermark(coverage, offsetMinutes = DEFAULT_OFFSET_MINUTES) {
  const cov = normalizeCoverage(coverage)
  let latest = null
  for (const entry of cov.daily) {
    if (!entry || !isValidDateKey(entry.toDate)) continue
    const end = dateKeyToMs(addDays(entry.toDate, 1), offsetMinutes)
    if (latest === null || end > latest) latest = end
  }
  for (const entry of cov.hourly) {
    if (!entry || !isValidDateKey(entry.date)) continue
    const toHour = Number(entry.toHour)
    if (!Number.isInteger(toHour) || toHour < 0 || toHour > 23) continue
    const end = dateKeyToMs(entry.date, offsetMinutes) + (toHour + 1) * HOUR_MS
    if (latest === null || end > latest) latest = end
  }
  return latest
}

export function monthsTouched(fromDate, toDate) {
  return [...new Set(daysInclusive(fromDate, toDate).map((d) => monthKey(d)))]
}

/** Group elapsed daily aggregates into calendar months (used by year charts). */
export function monthlyTotalsFromDays(days, offsetMinutes = DEFAULT_OFFSET_MINUTES) {
  const result = new Map()
  for (const day of days) {
    const key = startOfMonth(day.date).slice(0, 7)
    if (!result.has(key)) result.set(key, { month: key, cells: [], totals: null })
    const bucket = result.get(key)
    bucket.cells.push(...day.cells)
  }
  for (const [key, bucket] of result) {
    bucket.totals = sumCells(bucket.cells)
  }
  return result
}

export { sumCells, RAW_KEYS }
