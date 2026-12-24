import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_DECIMALS,
  computeMetrics,
  computeRawMetrics,
  normalizeDecimals,
  peakValleyAvailable,
  roundHalfUp,
} from '../src/calculator.js'

test('all seven core metrics match the documented formulas and units', () => {
  const totals = { a: 2_000_000, b: 1_000_000, c: 600_000, d: 3_600_000, Q: 400, R: 12, Rhigh: 9, Rlow: 3 }
  const m = computeMetrics(totals)
  assert.equal(m.unitRequests.display, '33.3 times/r')
  assert.equal(m.unitOutput.display, '50.0 K/r')
  assert.equal(m.outputRate.display, '200.0 tok/K')
  assert.equal(m.cacheHitRate.display, '66.67%')
  assert.equal(m.unitTokens.display, '0.3 M/r')
  assert.equal(m.outputPerRequest.display, '1.5 K/times')
  assert.equal(m.requestsPerInput.display, '200.0 times/M')
  assert.equal(m.peakValley.display, '300.00%')
  assert.deepEqual(DEFAULT_DECIMALS, {
    unitRequests: 1,
    unitOutput: 1,
    outputRate: 1,
    cacheHitRate: 2,
    unitTokens: 1,
    outputPerRequest: 1,
    requestsPerInput: 1,
    peakValley: 2,
  })
})

test('half-up rounding on decimal representation avoids 1.005 and 2.675 artifacts', () => {
  assert.equal(roundHalfUp(1.005, 2), 1.01)
  assert.equal(roundHalfUp(2.675, 2), 2.68)
  assert.equal(roundHalfUp(1.2345, 3), 1.235)
  assert.equal(roundHalfUp(1.2344, 2), 1.23)
  assert.equal(roundHalfUp(0, 2), 0)
  assert.equal(roundHalfUp(1234.5, 0), 1235)
  assert.equal(roundHalfUp(1e-17, 2), 0, 'very small scientific-notation values must not become NaN')
  assert.equal(roundHalfUp(0.00999, 2), 0.01)
  assert.equal(roundHalfUp(1e12 + 0.5, 0), 1e12 + 1)
  assert.equal(Number.isFinite(roundHalfUp(0.0000001, 3)), true)
})

test('decimal places are clamped to 0..3, globally or per metric', () => {
  assert.equal(normalizeDecimals(-2).cacheHitRate, 0)
  assert.equal(normalizeDecimals(9).unitRequests, 3)
  const per = normalizeDecimals({ unitRequests: 7, unitOutput: -1, cacheHitRate: 2.6 })
  assert.equal(per.unitRequests, 3)
  assert.equal(per.unitOutput, 0)
  assert.equal(per.cacheHitRate, 3)
  assert.equal(per.unitTokens, 1)
  const m = computeMetrics({ a: 2, b: 1, c: 1, Q: 1, R: 1 }, { decimals: 0 })
  assert.equal(m.cacheHitRate.display, '67%')
  assert.equal(m.unitRequests.display, '1 times/r')
  const m3 = computeMetrics({ a: 2, b: 1, c: 1, Q: 1, R: 3 }, { decimals: { cacheHitRate: 3 } })
  assert.equal(m3.cacheHitRate.display, '66.667%')
  assert.equal(m3.unitRequests.display, '0.3 times/r')
})

test('zero denominators and missing inputs yield N/A instead of NaN or Infinity', () => {
  const zero = computeMetrics({ a: 0, b: 0, c: 0, d: 0, Q: 0, R: 0 })
  for (const metric of Object.values(zero)) {
    assert.equal(metric.value, null)
    assert.equal(metric.display, 'N/A')
  }
  const missingQ = computeMetrics({ a: 1000, b: 500, c: 250, R: 1 })
  assert.equal(missingQ.unitRequests.display, 'N/A')
  assert.equal(missingQ.outputPerRequest.display, 'N/A')
  assert.equal(missingQ.requestsPerInput.display, 'N/A')
  assert.equal(missingQ.cacheHitRate.display, '66.67%')
  assert.equal(missingQ.unitOutput.display, '0.3 K/r')
  const missingR = computeRawMetrics({ a: 1, b: 1, c: 1, Q: 1, R: null })
  assert.equal(missingR.unitRequests, null)
  assert.equal(missingR.outputRate, 500)
  assert.equal(computeRawMetrics({ a: 1, b: 1, c: 1 }).cacheHitRate, 50)
})

test('d falls back to a+b+c only when the directly supplied total is missing', () => {
  const raw = computeRawMetrics({ a: 100, b: 200, c: 300, R: 1 })
  assert.equal(raw.unitTokens, 600 / 1_000_000)
  const direct = computeRawMetrics({ a: 100, b: 200, c: 300, d: 1000, R: 1 })
  assert.equal(direct.unitTokens, 1000 / 1_000_000)
})

test('peak/valley ratio caps at 2000% by default and is configurable', () => {
  const capped = computeMetrics({ a: 1, b: 1, c: 1, Q: 1, R: 5, Rhigh: 5, Rlow: 0 })
  assert.equal(capped.peakValley.display, '2000.00%')
  const custom = computeMetrics({ a: 1, b: 1, c: 1, Q: 1, R: 5, Rhigh: 5, Rlow: 0 }, { peakValleyCapPercent: 1500 })
  assert.equal(custom.peakValley.display, '1500.00%')
  const high = computeMetrics({ a: 1, b: 1, c: 1, Q: 1, R: 30, Rhigh: 20, Rlow: 10 }, { peakValleyCapPercent: 150 })
  assert.equal(high.peakValley.display, '150.00%')
  const bothZero = computeMetrics({ a: 0, b: 0, c: 0, Q: 0, R: 0, Rhigh: 0, Rlow: 0 })
  assert.equal(bothZero.peakValley.display, 'N/A')
  const missing = computeMetrics({ a: 1, b: 1, c: 1, Q: 1, R: 1 })
  assert.equal(missing.peakValley.display, 'N/A')
})

test('optional peak/valley metric is hidden when data is absent or there is no activity', () => {
  const withData = { a: 1, b: 1, c: 1, Q: 1, R: 5, Rhigh: 4, Rlow: 1 }
  assert.equal(peakValleyAvailable(withData, computeMetrics(withData)), true)
  assert.equal(peakValleyAvailable({ a: 1, b: 1, c: 1, Q: 1, R: 1 }, computeMetrics({ a: 1, b: 1, c: 1, Q: 1, R: 1 })), false)
  assert.equal(peakValleyAvailable({ a: 0, b: 0, c: 0, Q: 0, R: 0, Rhigh: 0, Rlow: 0 }, computeMetrics({ a: 0, b: 0, c: 0, Q: 0, R: 0, Rhigh: 0, Rlow: 0 })), false)
})
