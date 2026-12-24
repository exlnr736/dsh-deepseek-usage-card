import test from 'node:test'
import assert from 'node:assert/strict'
import { PEAK_HOLIDAY_DAYS, isPeakAtMs } from '../src/peak.js'
import { aggregateRange } from '../src/aggregator.js'
import { computeMetrics } from '../src/calculator.js'
import { buildReportAlerts } from '../src/reports.js'
import { localMs } from './helpers.js'

test('peak periods follow Beijing weekdays 09-12 and 14-18, excluding holidays and weekends', () => {
  assert.equal(PEAK_HOLIDAY_DAYS.has('2026-10-01'), true)
  assert.equal(isPeakAtMs(localMs('2026-12-21', 8) + 59 * 60_000), false)
  assert.equal(isPeakAtMs(localMs('2026-12-21', 9)), true)
  assert.equal(isPeakAtMs(localMs('2026-12-21', 11) + 59 * 60_000), true)
  assert.equal(isPeakAtMs(localMs('2026-12-21', 12)), false)
  assert.equal(isPeakAtMs(localMs('2026-12-21', 13) + 59 * 60_000), false)
  assert.equal(isPeakAtMs(localMs('2026-12-21', 14)), true)
  assert.equal(isPeakAtMs(localMs('2026-12-21', 17) + 59 * 60_000), true)
  assert.equal(isPeakAtMs(localMs('2026-12-21', 18)), false)
  assert.equal(isPeakAtMs(localMs('2026-12-19', 10)), false, 'Saturday is off-peak')
  assert.equal(isPeakAtMs(localMs('2026-12-20', 15)), false, 'Sunday is off-peak')
  assert.equal(isPeakAtMs(localMs('2026-10-01', 10)), false, 'National Day holiday is off-peak')
  assert.equal(isPeakAtMs(localMs('2026-10-08', 10)), true, 'normal Thursday after holiday is peak')
  assert.equal(isPeakAtMs(localMs('2027-06-09', 10)), false, 'Dragon Boat holiday in 2027')
  assert.equal(isPeakAtMs(localMs('2027-06-10', 10)), true)
})

test('hourly cost records derive Rhigh/Rlow from the built-in pricing periods', () => {
  const rec = (date, hour, R = 1, extra = {}) => ({ date, hour, a: 10, b: 0, c: 1, d: 11, Q: 1, R, ...extra })
  const records = [rec('2026-12-21', 9), rec('2026-12-21', 10), rec('2026-12-21', 14), rec('2026-12-21', 20)]
  const coverage = { daily: [], hourly: [{ date: '2026-12-21', fromHour: 0, toHour: 23, pulledAt: 1 }] }
  const agg = aggregateRange({
    records,
    coverage,
    fromDate: '2026-12-21',
    toDate: '2026-12-21',
    watermarkMs: localMs('2026-12-22', 1),
  })
  assert.equal(agg.totals.R, 4)
  assert.equal(agg.totals.Rhigh, 3)
  assert.equal(agg.totals.Rlow, 1)
  assert.equal(computeMetrics(agg.totals).peakValley.display, '300.00%')
})

test('a daily-only fallback day without an hourly split makes peak/valley unavailable, not estimated', () => {
  const hourly = [9, 10, 14, 20].map((hour) => ({ date: '2026-12-21', hour, a: 10, b: 0, c: 1, d: 11, Q: 1, R: 1 }))
  const dailyOnly = { date: '2026-12-22', hour: null, a: 100, b: 0, c: 10, d: 110, Q: 1, R: 2 }
  const explicitDaily = { date: '2026-12-23', hour: null, a: 100, b: 0, c: 10, d: 110, Q: 1, R: 2, Rhigh: 1.4, Rlow: 0.6 }
  const coverage = {
    daily: [
      { fromDate: '2026-12-22', toDate: '2026-12-22', pulledAt: 1 },
      { fromDate: '2026-12-23', toDate: '2026-12-23', pulledAt: 1 },
    ],
    hourly: [{ date: '2026-12-21', fromHour: 0, toHour: 23, pulledAt: 1 }],
  }
  const mixed = aggregateRange({
    records: [...hourly, dailyOnly],
    coverage,
    fromDate: '2026-12-21',
    toDate: '2026-12-22',
    watermarkMs: localMs('2026-12-23', 1),
  })
  assert.equal(mixed.totals.R, 6)
  assert.equal(mixed.totals.Rhigh, null)
  assert.equal(mixed.totals.Rlow, null)
  const imported = aggregateRange({
    records: [dailyOnly, explicitDaily],
    coverage,
    fromDate: '2026-12-22',
    toDate: '2026-12-23',
    watermarkMs: localMs('2026-12-24', 1),
  })
  // 2026-12-22 has no explicit split, so the two-day totals remain N/A.
  assert.equal(imported.totals.Rhigh, null)
  const explicitOnly = aggregateRange({
    records: [explicitDaily],
    coverage,
    fromDate: '2026-12-23',
    toDate: '2026-12-23',
    watermarkMs: localMs('2026-12-24', 1),
  })
  assert.equal(explicitOnly.totals.Rhigh, 1.4)
  assert.equal(explicitOnly.totals.Rlow, 0.6)
})

test('partial current-day hourly data still yields peak/valley for elapsed hours only', () => {
  const records = [
    { date: '2026-12-21', hour: 9, a: 1, b: 0, c: 1, d: 2, Q: 1, R: 1 },
    { date: '2026-12-21', hour: 10, a: 1, b: 0, c: 1, d: 2, Q: 1, R: 1 },
    { date: '2026-12-21', hour: 11, a: 1, b: 0, c: 1, d: 2, Q: 1, R: 1 },
    { date: '2026-12-21', hour: 12, a: 1, b: 0, c: 1, d: 2, Q: 1, R: 1 },
    { date: '2026-12-21', hour: 14, a: 1, b: 0, c: 1, d: 2, Q: 1, R: 99 },
  ]
  const coverage = { daily: [], hourly: [{ date: '2026-12-21', fromHour: 0, toHour: 12, pulledAt: 1 }] }
  const agg = aggregateRange({
    records,
    coverage,
    fromDate: '2026-12-21',
    toDate: '2026-12-21',
    watermarkMs: localMs('2026-12-21', 13),
  })
  assert.equal(agg.totals.R, 4)
  assert.equal(agg.totals.Rhigh, 3)
  assert.equal(agg.totals.Rlow, 1)
})

test('report alerts are colored by severity for period-over-period changes', () => {
  const base = {
    comparable: true,
    current: { label: '本周', totals: { R: 77.77, d: 1000 } },
    previous: { label: '上周', totals: { R: 10, d: 800 } },
    comparison: { feePercent: 253.1, tokensPercent: 25, cacheHitPoints: -12, peakValleyPoints: null },
  }
  const alerts = buildReportAlerts(base)
  assert.equal(alerts.some((a) => a.level === 'error' && /本周消费较上周明显上升/.test(a.text)), true)
  assert.equal(alerts.some((a) => a.level === 'warn' && /缓存命中率较上周下降/.test(a.text)), true)
  const good = buildReportAlerts({
    comparable: true,
    current: { label: '本月', totals: { R: 20, d: 500 } },
    previous: { label: '上月', totals: { R: 30, d: 700 } },
    comparison: { feePercent: -33.3, tokensPercent: -28, cacheHitPoints: 12, peakValleyPoints: null },
  })
  assert.equal(good.length, 2)
  assert.equal(good.every((a) => a.level === 'good'), true)
  assert.deepEqual(buildReportAlerts({ ...base, comparable: false }), [])
})
