import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { computeMetrics, computeRawMetrics, METRIC_DEFS, roundHalfUp } from '../src/calculator.js'
import { aggregateRange } from '../src/aggregator.js'
import { createStore } from '../src/storage.js'
import { buildDashboardView, buildReportAlerts } from '../src/reports.js'
import { isPeakAtMs } from '../src/peak.js'
import {
  HOUR_MS,
  addDays,
  dateKeyToMs,
  daysInclusive,
  hoursElapsedInDay,
  msToParts,
  periodBounds,
  startOfMonth,
} from '../src/time.js'
import { localMs } from './helpers.js'

function prng(seed) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    return state / 0x100000000
  }
}

function refRaw(t = {}) {
  const n = (v) => (v === null || v === undefined || (typeof v === 'string' && v.trim() === '') || !Number.isFinite(Number(v)) || Number(v) < 0 ? null : Number(v))
  const a = n(t.a)
  const b = n(t.b)
  const c = n(t.c)
  const d0 = n(t.d)
  const q = n(t.Q)
  const r = n(t.R)
  const d = d0 !== null ? d0 : a !== null && b !== null && c !== null ? a + b + c : null
  const input = a !== null && b !== null ? a + b : null
  const rh = n(t.Rhigh)
  const rl = n(t.Rlow)
  return {
    unitRequests: q !== null && r ? q / r : null,
    unitOutput: r ? (c !== null ? c / (r * 1000) : null) : null,
    outputRate: input && c !== null ? (c / input) * 1000 : null,
    cacheHitRate: input && a !== null ? (a / input) * 100 : null,
    unitTokens: r && d !== null ? d / (r * 1_000_000) : null,
    outputPerRequest: q && c !== null ? c / (q * 1000) : null,
    requestsPerInput: q !== null && a ? q / (a / 1_000_000) : null,
    peakValley: rh !== null && rl !== null ? (rl === 0 ? (rh > 0 ? 2000 : null) : Math.min((rh / rl) * 100, 2000)) : null,
  }
}

test('randomized formula audit (4000 cases): all metrics match an independent reference and stay finite', () => {
  const rand = prng(0xC0FFEE)
  const pick = (arr) => arr[Math.floor(rand() * arr.length)]
  const randomNumber = () => pick([0, 0, 0.01, 1, 7, 100, 1234.567, 1e6, 1e9, 1e12, rand() * 1e7])
  for (let i = 0; i < 4000; i += 1) {
    const totals = {}
    for (const key of ['a', 'b', 'c', 'd', 'Q', 'R']) {
      if (rand() < 0.18) totals[key] = null
      else if (rand() < 0.08) totals[key] = pick(['', -1, 'oops', undefined])
      else totals[key] = randomNumber()
    }
    if (rand() < 0.35) {
      totals.Rhigh = rand() < 0.2 ? null : randomNumber()
      totals.Rlow = rand() < 0.2 ? null : randomNumber()
    }
    const decimals = i % 4
    const metrics = computeMetrics(totals, { decimals })
    const ref = refRaw(totals)
    assert.deepEqual(Object.keys(metrics).sort(), METRIC_DEFS.map((d) => d.key).sort())
    for (const def of METRIC_DEFS) {
      const expected = ref[def.key] === null ? null : roundHalfUp(ref[def.key], decimals)
      assert.equal(metrics[def.key].value, expected, `${def.key} case ${i}: ${JSON.stringify(totals)}`)
      if (expected === null) assert.equal(metrics[def.key].display, 'N/A')
      else if (def.unit === '%') assert.equal(metrics[def.key].display, expected.toFixed(decimals) + '%')
      else assert.equal(metrics[def.key].display, expected.toFixed(decimals) + ' ' + def.unit)
      assert.equal(Number.isFinite(metrics[def.key].value ?? 0), true)
    }
    assert.equal(metrics.outputRate.unit, 'tok/K')
    assert.equal(metrics.requestsPerInput.name, '请求输入比')
  }
})

test('randomized aggregation audit (24 seeds): totals, peak/off-peak sums and coverage match naive references', () => {
  for (let seed = 1; seed <= 24; seed += 1) {
    const rand = prng(seed * 2654435761)
    const from = '2026-11-18'
    const days = 55
    const to = addDays(from, days - 1)
    const records = []
    const coverage = { daily: [], hourly: [] }
    const naive = { a: 0, b: 0, c: 0, d: 0, Q: 0, R: 0, high: 0, low: 0 }
    for (let offset = 0; offset < days; offset += 1) {
      const date = addDays(from, offset)
      coverage.hourly.push({ date, fromHour: 0, toHour: 23, pulledAt: 1 })
      for (let hour = 0; hour < 24; hour += 1) {
        if (rand() < 0.45) continue
        const a = Math.floor(rand() * 500000)
        const b = Math.floor(rand() * 100000)
        const c = Math.floor(rand() * 50000)
        const q = Math.floor(rand() * 50)
        const R = Math.round(rand() * 10000) / 100
        records.push({ date, hour, a, b, c, d: a + b + c, Q: q, R })
        naive.a += a
        naive.b += b
        naive.c += c
        naive.d += a + b + c
        naive.Q += q
        naive.R += R
        if (isPeakAtMs(dateKeyToMs(date, 480) + hour * HOUR_MS)) naive.high += R
        else naive.low += R
      }
    }
    const agg = aggregateRange({ records, coverage, fromDate: from, toDate: to, watermarkMs: localMs(addDays(to, 1), 6) })
    assert.equal(agg.complete, true, `seed ${seed}`)
    assert.equal(agg.expectedCells, days)
    assert.equal(agg.coveredCells, days)
    assert.equal(agg.days.length, days)
    assert.equal(agg.totals.a, naive.a)
    assert.equal(agg.totals.b, naive.b)
    assert.equal(agg.totals.c, naive.c)
    assert.equal(agg.totals.d, naive.d)
    assert.equal(agg.totals.Q, naive.Q)
    assert.ok(Math.abs(agg.totals.R - naive.R) < 1e-6)
    assert.ok(Math.abs(agg.totals.Rhigh - naive.high) < 1e-6)
    assert.ok(Math.abs(agg.totals.Rlow - naive.low) < 1e-6)
    assert.ok(Math.abs(agg.totals.Rhigh + agg.totals.Rlow - agg.totals.R) < 1e-6, 'peak + off-peak must equal total spend')
    const raw = computeRawMetrics(agg.totals)
    const expectedRatio = naive.low === 0 ? (naive.high > 0 ? 2000 : null) : Math.min((naive.high / naive.low) * 100, 2000)
    if (expectedRatio === null) assert.equal(raw.peakValley, null)
    else assert.ok(Math.abs(raw.peakValley - expectedRatio) < 1e-6)
  }
})

test('randomized gap audit: covering one period does not turn uncovered days into zero', () => {
  const rand = prng(987654321)
  for (let seed = 0; seed < 40; seed += 1) {
    const from = '2026-10-01'
    const days = 1 + Math.floor(rand() * 12)
    const to = addDays(from, days - 1)
    const coverage = { daily: [], hourly: [] }
    const records = []
    let covered = 0
    let expectedTotalR = 0
    for (let i = 0; i < days; i += 1) {
      const date = addDays(from, i)
      if (rand() < 0.55) {
        coverage.daily.push({ fromDate: date, toDate: date, pulledAt: 1 })
        covered += 1
        if (rand() < 0.7) {
          const R = Math.round(rand() * 1000) / 100
          expectedTotalR += R
          records.push({ date, hour: null, a: 1, b: 0, c: 1, d: 2, Q: 1, R })
        }
      }
    }
    const agg = aggregateRange({ records, coverage, fromDate: from, toDate: to, watermarkMs: localMs(addDays(to, 1), 1) })
    assert.equal(agg.expectedCells, days)
    assert.equal(agg.coveredCells, covered)
    assert.equal(agg.complete, covered === days)
    assert.ok(Math.abs(agg.totals.R - expectedTotalR) < 1e-9)
    if (covered < days) assert.equal(agg.totals.Rhigh, null, 'mixed daily fallback must not fabricate peak-valley')
  }
})

test('calendar edge audit: leap day, month ends, year-end, offsets and cutoff-style elapsed hours', () => {
  assert.deepEqual(periodBounds('month', '2028-02-10'), { fromDate: '2028-02-01', toDate: '2028-02-29' })
  assert.equal(daysInclusive('2028-02-28', '2028-03-01').length, 3)
  assert.equal(addDays('2028-02-28', 1), '2028-02-29')
  assert.equal(addDays('2028-12-31', 1), '2029-01-01')
  assert.deepEqual(periodBounds('year', '2028-06-01'), { fromDate: '2028-01-01', toDate: '2028-12-31' })
  assert.equal(periodBounds('quarter', '2028-02-29').toDate, '2028-03-31')
  assert.equal(msToParts(0, 480).date, '1970-01-01')
  assert.equal(msToParts(0, -300).date, '1969-12-31')
  assert.equal(hoursElapsedInDay(localMs('2026-12-24', 0), '2026-12-24'), 0)
  assert.equal(hoursElapsedInDay(localMs('2026-12-24', 0) + HOUR_MS - 1, '2026-12-24'), 0)
  assert.equal(hoursElapsedInDay(localMs('2026-12-24', 0) + HOUR_MS, '2026-12-24'), 1)
  assert.equal(hoursElapsedInDay(localMs('2026-12-25', 0), '2026-12-24'), 24)
  assert.equal(hoursElapsedInDay(localMs('2026-12-25', 0) + 5 * HOUR_MS, '2026-12-24'), 24)
})

test('large-history stress (365 days × 24h): year aggregation, peak sums and dashboard remain correct and fast', (t) => {
  const rand = prng(20261224)
  const records = []
  const coverage = { daily: [], hourly: [] }
  let totalR = 0
  const start = '2026-01-01'
  let date = start
  while (date <= '2026-12-31') {
    coverage.hourly.push({ date, fromHour: 0, toHour: 23, pulledAt: 1 })
    for (let hour = 0; hour < 24; hour += 1) {
      const a = Math.floor(rand() * 5_000_000)
      const b = Math.floor(rand() * 500_000)
      const c = Math.floor(rand() * 200_000)
      const Q = 1 + Math.floor(rand() * 200)
      const R = Math.round(rand() * 20000) / 100
      totalR += R
      records.push({ date, hour, a, b, c, d: a + b + c, Q, R })
    }
    date = addDays(date, 1)
  }
  let t0 = performance.now()
  const agg = aggregateRange({ records, coverage, fromDate: start, toDate: '2026-12-31', watermarkMs: localMs('2027-01-01', 1) })
  const aggMs = performance.now() - t0
  assert.equal(records.length, 365 * 24)
  assert.equal(agg.complete, true)
  assert.equal(agg.coveredCells, 365)
  assert.ok(Math.abs(agg.totals.R - totalR) < 1e-4)
  assert.ok(Math.abs(agg.totals.Rhigh + agg.totals.Rlow - agg.totals.R) < 1e-4)
  const config = {
    intervalHours: 6, decimals: { ...computeDecimalsDefault() }, weekStart: 1, timezoneOffsetMinutes: 480,
    budgetEnabled: false, dailyBudget: null, monthlyBudget: null, peakValleyCapPercent: 2000, initialBackfillDays: 30,
    timeoutMs: 15000, maxRetries: 1,
  }
  t0 = performance.now()
  const view = buildDashboardView({ records, coverage, view: 'year', nowMs: localMs('2026-12-31', 23) + 59 * 60_000, watermarkMs: localMs('2027-01-01', 0), config })
  const viewMs = performance.now() - t0
  assert.equal(view.chart.labels.length, 12)
  assert.equal(view.selected.hasData, true)
  assert.ok(view.selected.metrics.unitRequests.value !== null)
  assert.ok(aggMs < 1500, `aggregateRange took ${aggMs.toFixed(1)}ms`)
  assert.ok(viewMs < 3000, `buildDashboardView took ${viewMs.toFixed(1)}ms`)
  t.diagnostic(`stress: 8760 hourly records; aggregate ${aggMs.toFixed(1)}ms; dashboard ${viewMs.toFixed(1)}ms`)
})

function computeDecimalsDefault() {
  return { unitRequests: 1, unitOutput: 1, outputRate: 1, cacheHitRate: 2, unitTokens: 1, outputPerRequest: 1, requestsPerInput: 1, peakValley: 2 }
}

test('large backup stress: 3 full months JSON/CSV round-trip preserves sums, counts and coverage', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsuc-robust-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const source = createStore(join(dir, 'a'))
  const records = []
  const coverage = { daily: [], hourly: [] }
  let totalR = 0
  let hourCount = 0
  for (const month of ['2026-10', '2026-11', '2026-12']) {
    const start = `${month}-01`
    const endDate = addDays(start, 0)
    let d = start
    const monthEnd = month === '2026-10' || month === '2026-12' ? `${month}-31` : `${month}-30`
    while (d <= monthEnd) {
      coverage.hourly.push({ date: d, fromHour: 0, toHour: 23, pulledAt: 1 })
      const lead = dateKeyToMs(d, 480)
      for (let h = 0; h < 24; h += 1) {
        const R = Math.round((((lead / HOUR_MS + h) % 113) + 1)) / 10
        totalR += R
        hourCount += 1
        records.push({ date: d, hour: h, a: 1000, b: 200, c: 100, d: 1300, Q: 2, R, pulledAt: 1, source: 'stress' })
      }
      d = addDays(d, 1)
    }
  }
  source.upsert(records, coverage, { nowMs: 1 })
  const json = source.exportBackup('json')
  const csv = source.exportBackup('csv')
  const targetJson = createStore(join(dir, 'b'))
  const targetCsv = createStore(join(dir, 'c'))
  const statsJson = targetJson.importBackup('json', json.content, { mode: 'merge', nowMs: 2 })
  const statsCsv = targetCsv.importBackup('csv', csv.content, { mode: 'merge', nowMs: 2 })
  assert.equal(statsJson.recordsAdded, hourCount)
  assert.equal(statsCsv.recordsAdded, hourCount)
  for (const part of [targetJson, targetCsv]) {
    let sum = 0
    let count = 0
    for (const month of ['2026-10', '2026-11', '2026-12']) {
      const doc = part.readMonth(month)
      count += doc.records.length
      for (const r of doc.records) sum += r.R
      assert.equal(doc.coverage.hourly.length, daysInclusive(`${month}-01`, month === '2026-11' ? `${month}-30` : `${month}-31`).length)
    }
    assert.equal(count, hourCount)
    assert.ok(Math.abs(sum - totalR) < 1e-6)
  }
  assert.ok(json.content.length > 1000)
  assert.ok(csv.content.length > 1000)
  t.diagnostic(`backup stress: ${hourCount} hourly records; JSON ${Math.round(json.content.length / 1024)}KB; CSV ${Math.round(csv.content.length / 1024)}KB`)
})

test('weekly top-bar alert data is present for every view and uses the same severity rules', () => {
  const config = {
    intervalHours: 6, decimals: computeDecimalsDefault(), weekStart: 1, timezoneOffsetMinutes: 480,
    budgetEnabled: false, dailyBudget: null, monthlyBudget: null, peakValleyCapPercent: 2000, initialBackfillDays: 30,
    timeoutMs: 15000, maxRetries: 1,
  }
  const records = []
  const coverage = { daily: [], hourly: [] }
  // Two complete weeks: last week inexpensive, this week much more expensive.
  for (let i = 0; i < 14; i += 1) {
    const date = addDays('2026-12-14', i)
    const R = i < 7 ? 1 : 10
    records.push({ date, hour: null, a: 1000, b: 100, c: 100, d: 1200, Q: 10, R })
    coverage.daily.push({ fromDate: date, toDate: date, pulledAt: 1 })
  }
  const nowMs = localMs('2026-12-24', 18)
  const watermarkMs = localMs('2026-12-24', 17)
  // Dec 21-24 need hourly coverage for the current week; use hourly records for those dates.
  for (let i = 7; i < 14; i += 1) {
    const date = addDays('2026-12-14', i)
    records.splice(records.findIndex((r) => r.date === date && r.hour === null), 1)
    coverage.hourly.push({ date, fromHour: 0, toHour: i === 10 ? 16 : 23, pulledAt: 1 })
    for (let h = 0; h <= (i === 10 ? 16 : 23); h += 1) {
      records.push({ date, hour: h, a: 100, b: 10, c: 10, d: 120, Q: 1, R: i === 10 ? 10 / 17 : 10 / 24 })
    }
  }
  const view = buildDashboardView({ records, coverage, view: 'day', nowMs, watermarkMs, config })
  assert.ok(Array.isArray(view.weekAlerts))
  const feeAlert = view.weekAlerts.find((a) => /消费/.test(a.text))
  assert.ok(feeAlert && feeAlert.level === 'error')
  assert.match(feeAlert.text, /本周消费较上周明显上升/)
  // A synthetic warning should indeed be produced from the same report-alert builder.
  assert.equal(buildReportAlerts({ comparable: true, current: { label: '本周', totals: { R: 1 } }, previous: { label: '上周', totals: { R: 1 } }, comparison: { cacheHitPoints: 20 } }).some((a) => a.level === 'good'), true)
})
