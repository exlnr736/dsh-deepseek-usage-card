// Period summaries, report comparisons, chart series, and local-only alerts.

import {
  METRIC_DEFS,
  computeMetrics,
  computeRawMetrics,
  normalizeDecimals,
  roundHalfUp,
} from './calculator.js'
import { aggregateRange, monthlyTotalsFromDays, sumCells } from './aggregator.js'
import {
  DEFAULT_OFFSET_MINUTES,
  PERIOD_LABELS,
  addDays,
  dateKeyToMs,
  formatDateTime,
  msToParts,
  pad2,
  periodBounds,
  previousPeriodBounds,
} from './time.js'

export const PREVIOUS_LABELS = Object.freeze({
  day: '昨日',
  week: '上周',
  month: '上月',
  quarter: '上季度',
  year: '去年',
})

function metricsOf(totals, config) {
  return computeMetrics(totals, {
    decimals: normalizeDecimals(config.decimals),
    peakValleyCapPercent: config.peakValleyCapPercent,
  })
}

export function summarize(type, aggregate, options) {
  const { watermarkMs, config, offsetMinutes = DEFAULT_OFFSET_MINUTES } = options
  const metrics = metricsOf(aggregate.totals, config)
  const startMs = dateKeyToMs(aggregate.fromDate, offsetMinutes)
  const endExclusive = dateKeyToMs(addDays(aggregate.toDate, 1), offsetMinutes)
  const hasWatermark = Number.isFinite(watermarkMs)
  return {
    type,
    label: PERIOD_LABELS[type] ?? type,
    fromDate: aggregate.fromDate,
    toDate: aggregate.toDate,
    throughDate: aggregate.throughDate,
    hasData: aggregate.hasData,
    complete: aggregate.complete,
    ongoing: hasWatermark && watermarkMs >= startMs && watermarkMs < endExclusive,
    totals: aggregate.totals,
    metrics,
    coverage: {
      expectedCells: aggregate.expectedCells,
      coveredCells: aggregate.coveredCells,
      complete: aggregate.complete,
      ratio: aggregate.expectedCells === 0 ? 1 : aggregate.coveredCells / aggregate.expectedCells,
    },
  }
}

function percentChange(current, previous) {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous === 0) return null
  return roundHalfUp(((current - previous) / previous) * 100, 1)
}

function pointDelta(current, previous, digits = 2) {
  if (!Number.isFinite(current) || !Number.isFinite(previous)) return null
  return roundHalfUp(current - previous, digits)
}

export function buildReport({ type, current, previous, watermarkMs, config, offsetMinutes = DEFAULT_OFFSET_MINUTES }) {
  const decimals = normalizeDecimals(config.decimals)
  const rawCurrent = computeRawMetrics(current.totals, { peakValleyCapPercent: config.peakValleyCapPercent })
  const rawPrevious = computeRawMetrics(previous.totals, { peakValleyCapPercent: config.peakValleyCapPercent })
  const comparable =
    current.hasData && previous.hasData && previous.coverage.complete && current.coverage.coveredCells > 0
  const notes = []
  if (!current.hasData) notes.push('本期暂无可用数据。')
  if (!previous.hasData) notes.push('上期暂无可用数据，环比为 N/A。')
  else if (!previous.coverage.complete) notes.push('上期数据覆盖不完整，环比为 N/A。')
  if (current.ongoing) {
    notes.push(
      `本期进行中（数据截至 ${formatDateTime(watermarkMs, offsetMinutes)}），环比仅供参考。`,
    )
  }
  const comparison = comparable
    ? {
        feePercent: percentChange(current.totals.R, previous.totals.R),
        tokensPercent: percentChange(current.totals.d, previous.totals.d),
        cacheHitPoints: pointDelta(rawCurrent.cacheHitRate, rawPrevious.cacheHitRate, 2),
        peakValleyPoints: pointDelta(rawCurrent.peakValley, rawPrevious.peakValley, 2),
      }
    : { feePercent: null, tokensPercent: null, cacheHitPoints: null, peakValleyPoints: null }
  return {
    type,
    label: PREVIOUS_LABELS[type] ? `${PERIOD_LABELS[type]} vs ${PREVIOUS_LABELS[type]}` : String(type),
    comparable,
    current,
    previous: { ...previous, label: PREVIOUS_LABELS[type] ?? '上期' },
    comparison,
    notes,
    decimals,
  }
}

function valuesFromTotals(totals, config) {
  const raw = computeRawMetrics(totals, { peakValleyCapPercent: config.peakValleyCapPercent })
  const decimals = normalizeDecimals(config.decimals)
  const value = (n, d) => (n === null ? null : roundHalfUp(n, d))
  return {
    cost: totals.R === null || totals.R === undefined ? null : roundHalfUp(totals.R, Math.max(decimals.unitRequests, 2)),
    tokens: totals.d === null || totals.d === undefined ? null : totals.d,
    hitRate: value(raw.cacheHitRate, decimals.cacheHitRate),
    peakValley: value(raw.peakValley, decimals.peakValley),
  }
}

export const CHART_METRICS = Object.freeze([
  { key: 'cost', label: '费用' },
  { key: 'tokens', label: 'Token' },
  { key: 'hitRate', label: '缓存命中率' },
  { key: 'peakValley', label: '峰谷比' },
])

export function buildChart({ type, aggregate, config, watermarkMs, offsetMinutes = DEFAULT_OFFSET_MINUTES }) {
  const labels = []
  const series = { cost: [], tokens: [], hitRate: [], peakValley: [] }
  const push = (label, totals, covered = true) => {
    labels.push(label)
    const values = covered ? valuesFromTotals(totals, config) : { cost: null, tokens: null, hitRate: null, peakValley: null }
    for (const key of Object.keys(series)) series[key].push(values[key])
  }

  if (type === 'day') {
    const day = aggregate.days[0]
    if (day) {
      for (const cell of day.cells) {
        const label = cell.hour === null ? day.date : `${pad2(cell.hour)}:00`
        push(label, sumCells([cell]), cell.covered)
      }
    }
  } else if (type === 'year') {
    const grouped = monthlyTotalsFromDays(aggregate.days, offsetMinutes)
    for (const [month, bucket] of grouped) push(`${month.slice(5)}月`, bucket.totals, true)
  } else {
    for (const day of aggregate.days) push(day.date.slice(5), day.totals, day.hasData)
  }
  return { labels, series, watermarkMs: Number.isFinite(watermarkMs) ? watermarkMs : null }
}

function rateOf(totals) {
  if (!totals) return null
  const raw = computeRawMetrics(totals)
  return raw.cacheHitRate
}

/** Budget tone: green through 100%, orange through 120%, red above 120%. */
export function budgetRatioTone(actual, reference) {
  const a = Number(actual)
  const b = Number(reference)
  if (actual === null || actual === undefined || !Number.isFinite(a)) return 'green'
  if (reference === null || reference === undefined || !Number.isFinite(b) || b <= 0) return 'green'
  if (a > b * 1.2) return 'red'
  if (a > b) return 'orange'
  return 'green'
}

/** Weekly reference = 25% of monthly budget + 100% of daily budget. */
export function weekBudgetReference(config) {
  if (!config || config.budgetEnabled !== true) return null
  const daily = Number(config.dailyBudget)
  const monthly = Number(config.monthlyBudget)
  if (!Number.isFinite(daily) || daily <= 0 || !Number.isFinite(monthly) || monthly <= 0) return null
  return monthly * 0.25 + daily
}

/** Local rules only; no notifications, no network, no model calls. */
export function buildAlerts({ today, week, month, lastDays, config }) {
  const alerts = []
  if (config.budgetEnabled === true) {
    const dailyBudget = Number(config.dailyBudget)
    const monthlyBudget = Number(config.monthlyBudget)
    const addBudgetAlert = (actual, reference, text) => {
      const tone = budgetRatioTone(actual, reference)
      if (tone === 'green') return
      alerts.push({ level: tone === 'red' ? 'error' : 'warn', text })
    }
    if (Number.isFinite(dailyBudget) && dailyBudget > 0 && today?.totals?.R !== null && today?.totals?.R !== undefined) {
      addBudgetAlert(today.totals.R, dailyBudget, `今日消费 ¥${today.totals.R.toFixed(2)} 已超过日预算 ¥${(today.totals.R - dailyBudget).toFixed(2)}。`)
    }
    const weekReference = weekBudgetReference(config)
    if (weekReference !== null && week?.totals?.R !== null && week?.totals?.R !== undefined) {
      addBudgetAlert(week.totals.R, weekReference, `本周消费 ¥${week.totals.R.toFixed(2)} 已超过周参考值 ¥${(week.totals.R - weekReference).toFixed(2)}。`)
    }
    if (Number.isFinite(monthlyBudget) && monthlyBudget > 0 && month?.totals?.R !== null && month?.totals?.R !== undefined) {
      addBudgetAlert(month.totals.R, monthlyBudget, `本月消费 ¥${month.totals.R.toFixed(2)} 已超过月预算 ¥${(month.totals.R - monthlyBudget).toFixed(2)}。`)
    }
  }
  const days = Array.isArray(lastDays) ? lastDays.filter((d) => d && d.hasData && d.complete) : []
  if (days.length >= 2) {
    const prev = days[days.length - 2]
    const last = days[days.length - 1]
    const prevRate = rateOf(prev.totals)
    const lastRate = rateOf(last.totals)
    if (prevRate !== null && lastRate !== null && prevRate - lastRate >= 10) {
      alerts.push({
        level: prevRate - lastRate >= 20 ? 'error' : 'warn',
        text: `${last.date} 缓存命中率 ${lastRate.toFixed(1)}%，较 ${prev.date} 的 ${prevRate.toFixed(1)}% 下降超过 10 个百分点。`,
      })
    }
    const prevCost = prev.totals.R
    const lastCost = last.totals.R
    if (
      Number.isFinite(prevCost) &&
      Number.isFinite(lastCost) &&
      lastCost > prevCost * 1.5 &&
      lastCost - prevCost >= 0.5
    ) {
      alerts.push({
        level: lastCost > prevCost * 3 && lastCost - prevCost >= 5 ? 'error' : 'warn',
        text: `${last.date} 消费 ¥${lastCost.toFixed(2)}，较 ${prev.date} 的 ¥${prevCost.toFixed(2)} 明显上升。`,
      })
    }
    if (last.totals.Rlow === 0 && (last.totals.Rhigh ?? 0) > 0) {
      alerts.push({ level: 'info', text: `${last.date} 谷时消费为 0，峰谷消耗比已按上限封顶。` })
    }
  }
  return alerts
}

/**
 * Local period-over-period alerts for week/month/quarter/year reports.
 * Colors: red = large unfavorable change, orange = notable unfavorable change.
 * Favorable fee changes stay silent (amount/budget alerts are only shown when
 * orange or red); cache-hit improvements may still surface as green. Returns
 * no alerts when the previous period is not comparable or coverage is incomplete.
 */
export function buildReportAlerts(report) {
  const alerts = []
  if (!report || report.comparable !== true) return alerts
  const c = report.comparison || {}
  const cur = report.current || {}
  const prev = report.previous || {}
  const curLabel = cur.label ?? '本期'
  const prevLabel = prev.label ?? '上期'
  const curR = cur.totals?.R
  const prevR = prev.totals?.R
  if (c.feePercent !== null && c.feePercent !== undefined && Number.isFinite(curR) && Number.isFinite(prevR)) {
    const delta = curR - prevR
    const amount = `¥${curR.toFixed(2)}，${prevLabel} ¥${prevR.toFixed(2)}`
    if (c.feePercent >= 50 && delta >= 1) {
      alerts.push({ level: 'error', text: `${curLabel}消费较${prevLabel}明显上升（${c.feePercent > 0 ? '+' : ''}${c.feePercent.toFixed(1)}%）：${amount}` })
    } else if (c.feePercent >= 20 && delta >= 0.5) {
      alerts.push({ level: 'warn', text: `${curLabel}消费较${prevLabel}上升（${c.feePercent > 0 ? '+' : ''}${c.feePercent.toFixed(1)}%）：${amount}` })
    }
  }
  if (c.cacheHitPoints !== null && c.cacheHitPoints !== undefined) {
    if (c.cacheHitPoints <= -20) {
      alerts.push({ level: 'error', text: `${curLabel}缓存命中率较${prevLabel}下降 ${Math.abs(c.cacheHitPoints).toFixed(2)} 个百分点。` })
    } else if (c.cacheHitPoints <= -10) {
      alerts.push({ level: 'warn', text: `${curLabel}缓存命中率较${prevLabel}下降 ${Math.abs(c.cacheHitPoints).toFixed(2)} 个百分点。` })
    } else if (c.cacheHitPoints >= 10) {
      alerts.push({ level: 'good', text: `${curLabel}缓存命中率较${prevLabel}提升 ${c.cacheHitPoints.toFixed(2)} 个百分点。` })
    }
  }
  return alerts
}

/**
 * Build everything the client needs for one view from stored records.
 * Pure function (no disk, network, or clock access).
 */
export function buildDashboardView({ records, coverage, view = 'week', nowMs, watermarkMs, config, offsetMinutes = DEFAULT_OFFSET_MINUTES }) {
  const allowed = new Set(['day', 'week', 'month', 'quarter', 'year'])
  const selectedView = allowed.has(view) ? view : 'week'
  const weekStart = Number.isInteger(config.weekStart) && config.weekStart >= 0 && config.weekStart <= 6 ? config.weekStart : 1
  // Periods follow the real local calendar (today/this week/this month), while
  // aggregation stops at the last successfully covered watermark. This keeps
  // "今日" honest at a midnight cutoff, when today has zero covered hours yet.
  const anchorDate = msToParts(nowMs, offsetMinutes).date
  const hasWatermark = Number.isFinite(watermarkMs)
  const aggregate = (type, bounds) =>
    aggregateRange({
      records,
      coverage,
      fromDate: bounds.fromDate,
      toDate: bounds.toDate,
      watermarkMs: hasWatermark ? watermarkMs : undefined,
      offsetMinutes,
    })

  const todayBounds = periodBounds('day', anchorDate, weekStart)
  const weekBounds = periodBounds('week', anchorDate, weekStart)
  const viewBounds = periodBounds(selectedView, anchorDate, weekStart)
  const prevBounds = previousPeriodBounds(selectedView, viewBounds.fromDate, weekStart)

  const aggToday = aggregate('day', todayBounds)
  const aggWeek = aggregate('week', weekBounds)
  const aggSelected = aggregate(selectedView, viewBounds)
  const aggPrev = aggregate(selectedView, prevBounds)

  const summary = (type, agg) => summarize(type, agg, { watermarkMs, config, offsetMinutes })
  const today = summary('day', aggToday)
  const week = summary('week', aggWeek)
  const selected = summary(selectedView, aggSelected)
  const previous = { ...summary(selectedView, aggPrev), label: PREVIOUS_LABELS[selectedView] ?? '上期' }
  const report = buildReport({
    type: selectedView,
    current: selected,
    previous,
    watermarkMs,
    config,
    offsetMinutes,
  })
  const chart = buildChart({ type: selectedView, aggregate: aggSelected, config, watermarkMs, offsetMinutes })

  const lastDays = []
  const prevDay = addDays(anchorDate, -1)
  const prev2Day = addDays(anchorDate, -2)
  for (const date of [prev2Day, prevDay]) {
    const agg = aggregateRange({
      records,
      coverage,
      fromDate: date,
      toDate: date,
      watermarkMs: hasWatermark ? watermarkMs : undefined,
      offsetMinutes,
    })
    const daySummary = summarize('day', agg, { watermarkMs, config, offsetMinutes })
    lastDays.push({ date, totals: daySummary.totals, hasData: daySummary.hasData, complete: daySummary.complete })
  }
  const monthSummary = selectedView === 'month' ? selected : summary('month', aggregate('month', periodBounds('month', anchorDate, weekStart)))
  const alerts = buildAlerts({ today, week, month: monthSummary, lastDays, config })
  report.alerts = selectedView === 'day' ? alerts : buildReportAlerts(report)
  const prevWeek = {
    ...summary('week', aggregate('week', previousPeriodBounds('week', weekBounds.fromDate, weekStart))),
    label: PREVIOUS_LABELS.week,
  }
  const weekReport = buildReport({ type: 'week', current: week, previous: prevWeek, watermarkMs, config, offsetMinutes })
  const weekAlerts = buildReportAlerts(weekReport)

  return {
    anchorDate,
    view: selectedView,
    today,
    week,
    selected,
    previous,
    report,
    chart,
    alerts,
    weekAlerts,
    lastDays,
  }
}
