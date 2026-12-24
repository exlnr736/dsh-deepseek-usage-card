import test from 'node:test'
import assert from 'node:assert/strict'
import {
  aggregateRange,
  dateCoverage,
  deleteCoverageRange,
  isZeroRecord,
  mergeCoverage,
} from '../src/aggregator.js'
import { buildAlerts, buildDashboardView } from '../src/reports.js'
import { DEFAULT_DECIMALS } from '../src/calculator.js'
import { formatDateTime, previousPeriodBounds, periodBounds } from '../src/time.js'
import { localMs } from './helpers.js'

const fullHourCoverage = (date) => ({ date, fromHour: 0, toHour: 23, pulledAt: 1 })
const config = {
  intervalHours: 6,
  decimals: { ...DEFAULT_DECIMALS },
  weekStart: 1,
  timezoneOffsetMinutes: 480,
  budgetEnabled: false,
  dailyBudget: null,
  monthlyBudget: null,
  peakValleyCapPercent: 2000,
  initialBackfillDays: 30,
  timeoutMs: 15000,
  maxRetries: 1,
}
const hourRecord = (date, hour, x = {}) => ({
  date,
  hour,
  a: 0,
  b: 0,
  c: 0,
  d: 0,
  Q: 0,
  R: 0,
  ...x,
})
const dailyRecord = (date, x = {}) => ({
  date,
  hour: null,
  a: 0,
  b: 0,
  c: 0,
  d: 0,
  Q: 0,
  R: 0,
  ...x,
})

test('a fully covered past day prefers hourly details over the daily fallback', () => {
  const records = [
    dailyRecord('2026-12-23', { a: 1000, b: 100, c: 10, d: 1110, Q: 5, R: 1 }),
    hourRecord('2026-12-23', 10, { a: 200, b: 30, c: 5, d: 235, Q: 1, R: 0.2 }),
  ]
  const coverage = {
    daily: [{ fromDate: '2026-12-23', toDate: '2026-12-23', pulledAt: 1 }],
    hourly: [fullHourCoverage('2026-12-23')],
  }
  const agg = aggregateRange({
    records,
    coverage,
    fromDate: '2026-12-23',
    toDate: '2026-12-23',
    watermarkMs: localMs('2026-12-24', 1),
  })
  assert.equal(agg.days[0].source, 'hourly')
  assert.equal(agg.totals.a, 200)
  assert.equal(agg.totals.b, 30)
  assert.equal(agg.totals.c, 5)
  assert.equal(agg.totals.d, 235)
  assert.equal(agg.totals.Q, 1)
  assert.equal(agg.totals.R, 0.2)
  assert.equal(agg.complete, true)
  assert.equal(agg.expectedCells, 1)
  assert.equal(agg.coveredCells, 1)
})

test('a past day without complete hourly coverage falls back to covered daily data', () => {
  const records = [dailyRecord('2026-12-22', { a: 1000, b: 100, c: 10, d: 1110, Q: 5, R: 1 })]
  const coverage = { daily: [{ fromDate: '2026-12-22', toDate: '2026-12-22', pulledAt: 1 }], hourly: [] }
  const agg = aggregateRange({
    records,
    coverage,
    fromDate: '2026-12-22',
    toDate: '2026-12-22',
    watermarkMs: localMs('2026-12-24', 1),
  })
  assert.equal(agg.days[0].source, 'daily')
  assert.equal(agg.totals.a, 1000)
  assert.equal(agg.totals.R, 1)
  assert.equal(agg.complete, true)
})

test('an uncovered day is a gap, not a fake zero', () => {
  const agg = aggregateRange({
    records: [],
    coverage: { daily: [], hourly: [] },
    fromDate: '2026-12-22',
    toDate: '2026-12-22',
    watermarkMs: localMs('2026-12-24', 1),
  })
  assert.equal(agg.expectedCells, 1)
  assert.equal(agg.coveredCells, 0)
  assert.equal(agg.complete, false)
  assert.equal(agg.hasData, false)
  assert.equal(agg.totals.R, null)
  assert.equal(agg.totals.Q, null)
})

test('covered zero data is complete and produces zero totals so metrics become N/A', () => {
  const agg = aggregateRange({
    records: [],
    coverage: { daily: [], hourly: [fullHourCoverage('2026-12-22')] },
    fromDate: '2026-12-22',
    toDate: '2026-12-22',
    watermarkMs: localMs('2026-12-24', 1),
  })
  assert.equal(agg.complete, true)
  assert.equal(agg.hasData, true)
  assert.equal(agg.totals.a, 0)
  assert.equal(agg.totals.R, 0)
  assert.equal(agg.totals.Q, 0)
})

test('watermark day counts only elapsed hours before the watermark; the next hour is excluded', () => {
  const records = [
    hourRecord('2026-12-24', 1, { a: 10, b: 20, c: 30, d: 60, Q: 1, R: 0.1 }),
    hourRecord('2026-12-24', 16, { a: 100, b: 200, c: 300, d: 600, Q: 2, R: 0.5 }),
    hourRecord('2026-12-24', 17, { a: 9999, b: 9999, c: 9999, d: 9999, Q: 99, R: 99 }),
  ]
  const coverage = {
    daily: [],
    hourly: [{ date: '2026-12-24', fromHour: 0, toHour: 16, pulledAt: 100 }],
  }
  const agg = aggregateRange({
    records,
    coverage,
    fromDate: '2026-12-24',
    toDate: '2026-12-24',
    watermarkMs: localMs('2026-12-24', 17),
  })
  assert.equal(agg.expectedCells, 17)
  assert.equal(agg.coveredCells, 17)
  assert.equal(agg.complete, true)
  assert.equal(agg.days[0].cells.length, 17)
  assert.equal(agg.totals.a, 110)
  assert.equal(agg.totals.b, 220)
  assert.equal(agg.totals.c, 330)
  assert.equal(agg.totals.Q, 3)
  assert.equal(agg.totals.R, 0.6)
})

test('partial watermark-day coverage is reported as incomplete', () => {
  const coverage = { daily: [], hourly: [{ date: '2026-12-24', fromHour: 0, toHour: 15, pulledAt: 100 }] }
  const agg = aggregateRange({
    records: [],
    coverage,
    fromDate: '2026-12-24',
    toDate: '2026-12-24',
    watermarkMs: localMs('2026-12-24', 17),
  })
  assert.equal(agg.expectedCells, 17)
  assert.equal(agg.coveredCells, 16)
  assert.equal(agg.complete, false)
  assert.equal(agg.days[0].cells[16].covered, false)
})

test('a day with no elapsed hours (midnight cutoff) is not counted missing or zero', () => {
  const agg = aggregateRange({
    records: [],
    coverage: { daily: [], hourly: [] },
    fromDate: '2027-01-01',
    toDate: '2027-01-01',
    watermarkMs: localMs('2027-01-01', 0),
  })
  assert.equal(agg.expectedCells, 0)
  assert.equal(agg.coveredCells, 0)
  assert.equal(agg.complete, true)
  assert.equal(agg.hasData, false)
  assert.equal(agg.totals.R, null)
  assert.equal(agg.days.length, 0)
})

test('a multi-day range distinguishes covered and missing days', () => {
  const coverage = {
    daily: [
      { fromDate: '2026-12-20', toDate: '2026-12-21', pulledAt: 1 },
      { fromDate: '2026-12-23', toDate: '2026-12-23', pulledAt: 1 },
    ],
    hourly: [],
  }
  const agg = aggregateRange({
    records: [],
    coverage,
    fromDate: '2026-12-20',
    toDate: '2026-12-23',
    watermarkMs: localMs('2026-12-24', 1),
  })
  assert.equal(agg.expectedCells, 4)
  assert.equal(agg.coveredCells, 3)
  assert.equal(agg.complete, false)
  assert.equal(agg.days.find((d) => d.date === '2026-12-22').complete, false)
  assert.equal(agg.days.find((d) => d.date === '2026-12-23').complete, true)
})

test('a missing Q field yields N/A for Q-derived metrics instead of inventing counts', () => {
  const rec = hourRecord('2026-12-22', 0, { a: 100, b: 0, c: 10, d: 110, Q: null, R: 1 })
  const agg = aggregateRange({
    records: [rec],
    coverage: { daily: [], hourly: [fullHourCoverage('2026-12-22')] },
    fromDate: '2026-12-22',
    toDate: '2026-12-22',
    watermarkMs: localMs('2026-12-24', 1),
  })
  assert.equal(agg.totals.Q, null)
  const view = buildDashboardView({
    records: [rec],
    coverage: { daily: [{ fromDate: '2026-12-22', toDate: '2026-12-23', pulledAt: 1 }], hourly: [fullHourCoverage('2026-12-22'), fullHourCoverage('2026-12-23')] },
    view: 'day',
    nowMs: localMs('2026-12-22', 18),
    watermarkMs: localMs('2026-12-22', 17),
    config,
  })
  assert.equal(view.today.metrics.unitRequests.display, 'N/A')
  assert.equal(view.today.metrics.cacheHitRate.display, '100.00%')
})

test('period bounds handle week starts, quarters, years, and previous periods', () => {
  assert.deepEqual(periodBounds('week', '2026-12-24', 1), { fromDate: '2026-12-21', toDate: '2026-12-27' })
  assert.deepEqual(previousPeriodBounds('week', '2026-12-21', 1), { fromDate: '2026-12-14', toDate: '2026-12-20' })
  assert.deepEqual(periodBounds('week', '2026-12-24', 0), { fromDate: '2026-12-20', toDate: '2026-12-26' })
  assert.deepEqual(previousPeriodBounds('week', '2026-12-20', 0), { fromDate: '2026-12-13', toDate: '2026-12-19' })
  assert.deepEqual(periodBounds('month', '2026-12-24'), { fromDate: '2026-12-01', toDate: '2026-12-31' })
  assert.deepEqual(previousPeriodBounds('month', '2026-12-01'), { fromDate: '2026-11-01', toDate: '2026-11-30' })
  assert.deepEqual(periodBounds('quarter', '2026-05-10'), { fromDate: '2026-04-01', toDate: '2026-06-30' })
  assert.deepEqual(previousPeriodBounds('quarter', '2026-04-01'), { fromDate: '2026-01-01', toDate: '2026-03-31' })
  assert.deepEqual(periodBounds('quarter', '2026-11-10'), { fromDate: '2026-10-01', toDate: '2026-12-31' })
  assert.deepEqual(previousPeriodBounds('year', '2026-01-01'), { fromDate: '2025-01-01', toDate: '2025-12-31' })
  assert.deepEqual(previousPeriodBounds('day', '2027-01-01'), { fromDate: '2026-12-31', toDate: '2026-12-31' })
})

test('dashboard view builds today/week/selected report and month chart with gaps visible', () => {
  const records = []
  const coverage = { daily: [], hourly: [] }
  for (let day = 21; day <= 23; day += 1) {
    const date = `2026-12-${day}`
    records.push(dailyRecord(date, { a: 9000, b: 1000, c: 500, d: 10500, Q: 24, R: 2 }))
    coverage.daily.push({ fromDate: date, toDate: date, pulledAt: 1 })
  }
  for (let h = 0; h < 17; h += 1) {
    records.push(hourRecord('2026-12-24', h, { a: 100, b: 50, c: 25, d: 175, Q: 1, R: 0.25 }))
  }
  coverage.hourly.push({ date: '2026-12-24', fromHour: 0, toHour: 16, pulledAt: 2 })
  const nowMs = localMs('2026-12-24', 18) + 3 * 60_000
  const watermarkMs = localMs('2026-12-24', 17)
  const view = buildDashboardView({ records, coverage, view: 'month', nowMs, watermarkMs, config })
  assert.equal(view.anchorDate, '2026-12-24')
  assert.equal(view.today.metrics.cacheHitRate.display, '66.67%')
  assert.equal(view.today.totals.R, 17 * 0.25)
  assert.equal(view.today.coverage.expectedCells, 17)
  assert.equal(view.today.coverage.complete, true)
  assert.equal(view.week.totals.R, 6 + 17 * 0.25)
  assert.equal(view.week.coverage.complete, true)
  assert.equal(view.week.coverage.expectedCells, 3 + 17)
  assert.equal(view.selected.type, 'month')
  assert.equal(view.selected.coverage.complete, false, 'Dec 1-20 are uncovered gaps')
  assert.equal(view.selected.coverage.expectedCells, 23 + 17)
  assert.equal(view.selected.coverage.coveredCells, 3 + 17)
  assert.equal(view.selected.metrics.cacheHitRate.display, '88.17%')
  assert.equal(view.chart.labels.length, 24)
  assert.equal(view.chart.series.cost.at(-1), 4.25)
  assert.equal(view.report.current.type, 'month')
  assert.equal(view.report.previous.fromDate, '2026-11-01')
  assert.equal(view.report.comparable, false, 'previous month is not covered')
  assert.equal(view.report.comparison.feePercent, null)
  assert.equal(view.report.notes.length > 0, true)
})

test('coverage merging is idempotent and deletion trims only the selected range', () => {
  const base = {
    daily: [{ fromDate: '2026-12-01', toDate: '2026-12-10', pulledAt: 1 }],
    hourly: [{ date: '2026-12-10', fromHour: 0, toHour: 5, pulledAt: 1 }],
  }
  const merged = mergeCoverage(base, {
    daily: [{ fromDate: '2026-12-11', toDate: '2026-12-15', pulledAt: 2 }],
    hourly: [{ date: '2026-12-10', fromHour: 6, toHour: 23, pulledAt: 2 }],
  })
  assert.deepEqual(merged.daily, [{ fromDate: '2026-12-01', toDate: '2026-12-15', pulledAt: 2 }])
  assert.deepEqual(merged.hourly, [{ date: '2026-12-10', fromHour: 0, toHour: 23, pulledAt: 2 }])
  assert.deepEqual(mergeCoverage(merged, { daily: [], hourly: [] }), merged)
  const after = deleteCoverageRange(merged, '2026-12-05', '2026-12-12')
  assert.deepEqual(after.daily, [
    { fromDate: '2026-12-01', toDate: '2026-12-04', pulledAt: 2 },
    { fromDate: '2026-12-13', toDate: '2026-12-15', pulledAt: 2 },
  ])
  assert.deepEqual(after.hourly, [])
  assert.equal(dateCoverage(merged, '2026-12-10').complete, true)
  assert.equal(dateCoverage({ daily: [], hourly: [] }, '2026-12-10').complete, false)
})

test('records with Q=0 are treated as absent even if other fields accidentally exist', () => {
  assert.equal(isZeroRecord(hourRecord('2026-12-24', 1, { Q: 0, R: 1 })), true)
  assert.equal(isZeroRecord(hourRecord('2026-12-24', 1, { Q: 1, R: 0, a: 1 })), false)
  assert.equal(isZeroRecord(hourRecord('2026-12-24', 1, { Q: 1, R: 0 })), true)
  assert.equal(isZeroRecord(hourRecord('2026-12-24', 1, { Q: null, a: 0, b: 0, c: 0, R: 0 })), true)
  assert.equal(isZeroRecord(hourRecord('2026-12-24', 1, { Q: null, a: 10, R: 0 })), false)
})

test('alerts use local rules only and budget alerts stay off by default', () => {
  const today = { hasData: true, totals: { R: 5 } }
  const month = { totals: { R: 30 } }
  const lastDays = [
    { date: '2026-12-22', hasData: true, complete: true, totals: { a: 900, b: 100, c: 10, R: 2, Rhigh: 1.6, Rlow: 0.4 } },
    { date: '2026-12-23', hasData: true, complete: true, totals: { a: 200, b: 800, c: 10, R: 20, Rhigh: 20, Rlow: 0 } },
  ]
  const off = buildAlerts({ today, month, lastDays, config })
  assert.equal(off.some((a) => a.text.includes('预算')), false)
  assert.equal(off.some((a) => a.text.includes('缓存命中率')), true)
  assert.equal(off.some((a) => a.text.includes('明显上升')), true)
  assert.equal(off.some((a) => a.text.includes('谷时消费为 0')), true)
  const on = buildAlerts({ today, month, lastDays, config: { ...config, budgetEnabled: true, dailyBudget: 1, monthlyBudget: 10 } })
  assert.equal(on.some((a) => a.text.includes('日预算')), true)
  assert.equal(on.some((a) => a.text.includes('月预算')), true)
})
