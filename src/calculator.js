// Pure metric definitions. No I/O, no LLM, no rounding surprises.

export const METRIC_DEFS = Object.freeze([
  Object.freeze({ key: 'unitRequests', name: '单位请求量', unit: 'times/r', defaultDecimals: 1 }),
  Object.freeze({ key: 'unitOutput', name: '单位输出', unit: 'K/r', defaultDecimals: 1 }),
  Object.freeze({ key: 'outputRate', name: '输出率', unit: 'tok/K', defaultDecimals: 1 }),
  Object.freeze({ key: 'cacheHitRate', name: '缓存命中率', unit: '%', defaultDecimals: 2 }),
  Object.freeze({ key: 'unitTokens', name: '单位tok量', unit: 'M/r', defaultDecimals: 1 }),
  Object.freeze({ key: 'outputPerRequest', name: '输出请求比', unit: 'K/times', defaultDecimals: 1 }),
  Object.freeze({ key: 'requestsPerInput', name: '请求输入比', unit: 'times/M', defaultDecimals: 1 }),
  Object.freeze({ key: 'peakValley', name: '峰谷消耗比', unit: '%', defaultDecimals: 2, optional: true }),
])

export const METRIC_BY_KEY = Object.freeze(
  Object.fromEntries(METRIC_DEFS.map((def) => [def.key, def])),
)

export const DEFAULT_DECIMALS = Object.freeze(
  Object.fromEntries(METRIC_DEFS.map((def) => [def.key, def.defaultDecimals])),
)

function finiteNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

/** Clamp decimal places to the integer range 0..3. */
export function clampDecimals(value, fallback = 1) {
  const n = finiteNumber(value)
  if (n === null) return Math.max(0, Math.min(3, Math.trunc(fallback)))
  return Math.max(0, Math.min(3, Math.round(n)))
}

/**
 * Accept either one global number (applied to every metric) or a per-metric object.
 * Missing or invalid entries fall back to the documented defaults.
 */
export function normalizeDecimals(input) {
  const result = { ...DEFAULT_DECIMALS }
  if (typeof input === 'number' || typeof input === 'string') {
    const n = finiteNumber(input)
    if (n !== null) {
      for (const def of METRIC_DEFS) result[def.key] = clampDecimals(n, def.defaultDecimals)
    }
    return result
  }
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    for (const def of METRIC_DEFS) {
      if (Object.prototype.hasOwnProperty.call(input, def.key)) {
        result[def.key] = clampDecimals(input[def.key], def.defaultDecimals)
      }
    }
  }
  return result
}

/**
 * Half-up rounding on the decimal representation, avoiding binary artifacts like 1.005 -> 1.00.
 * All metrics are non-negative, so half-up equals JS Math.round's tie rule.
 */
export function roundHalfUp(value, digits = 0) {
  if (!Number.isFinite(value)) return null
  const d = clampDecimals(digits, 0)
  const sign = value < 0 ? -1 : 1
  const abs = Math.abs(value)
  // Split scientific notation explicitly: `${abs}e${d}` becomes invalid for
  // very small values such as 1e-17 ("1e-17e2"), which used to yield NaN.
  const [mantissa, exponent = '0'] = abs.toString().split('e')
  const shifted = Number(`${mantissa}e${Number(exponent) + d}`)
  const rounded = Math.round(shifted)
  return sign * (rounded / 10 ** d)
}

function safeNumber(value) {
  const n = finiteNumber(value)
  return n !== null && n >= 0 ? n : null
}

function ratio(numerator, denominator) {
  if (numerator === null || denominator === null || denominator === 0) return null
  return numerator / denominator
}

/** Raw (unrounded) metric values. null means N/A (missing input or zero denominator). */
export function computeRawMetrics(totals, options = {}) {
  const t = totals && typeof totals === 'object' ? totals : {}
  const a = safeNumber(t.a)
  const b = safeNumber(t.b)
  const c = safeNumber(t.c)
  const q = safeNumber(t.Q)
  const r = safeNumber(t.R)
  let d = safeNumber(t.d)
  if (d === null && a !== null && b !== null && c !== null) d = a + b + c
  const input = a !== null && b !== null ? a + b : null

  const rh = safeNumber(t.Rhigh)
  const rl = safeNumber(t.Rlow)
  const cap = (() => {
    const v = finiteNumber(options.peakValleyCapPercent)
    return v !== null && v >= 0 ? v : 2000
  })()
  let peakValley = null
  if (rh !== null && rl !== null) {
    if (rl === 0) {
      peakValley = rh > 0 ? cap : null
    } else {
      peakValley = Math.min((rh / rl) * 100, cap)
    }
  }

  return {
    unitRequests: ratio(q, r),
    unitOutput: r ? (c !== null ? c / (r * 1000) : null) : null,
    outputRate: input ? (c !== null ? (c / input) * 1000 : null) : null,
    cacheHitRate: input ? (a !== null ? (a / input) * 100 : null) : null,
    unitTokens: r ? (d !== null ? d / (r * 1_000_000) : null) : null,
    outputPerRequest: q ? (c !== null ? c / (q * 1000) : null) : null,
    requestsPerInput: a && q !== null ? q / (a / 1_000_000) : null,
    peakValley,
  }
}

/**
 * Compute rounded display metrics.
 * @returns {Record<string, {key:string,name:string,unit:string,decimals:number,value:number|null,display:string,optional?:boolean}>}
 */
export function computeMetrics(totals, options = {}) {
  const decimals = normalizeDecimals(options.decimals)
  const raw = computeRawMetrics(totals, options)
  const result = {}
  for (const def of METRIC_DEFS) {
    const value = raw[def.key] === null ? null : roundHalfUp(raw[def.key], decimals[def.key])
    const display =
      value === null
        ? 'N/A'
        : def.unit === '%'
          ? `${value.toFixed(decimals[def.key])}%`
          : `${value.toFixed(decimals[def.key])} ${def.unit}`
    result[def.key] = {
      key: def.key,
      name: def.name,
      unit: def.unit,
      decimals: decimals[def.key],
      value,
      display,
      optional: def.optional === true,
    }
  }
  return result
}

/** Whether the optional peak/valley metric should be shown. */
export function peakValleyAvailable(totals, metrics) {
  const t = totals ?? {}
  const hasValues = finiteNumber(t.Rhigh) !== null && finiteNumber(t.Rlow) !== null
  if (!hasValues) return false
  const r = safeNumber(t.R)
  // No usage at all means there is no meaningful ratio to show.
  if ((safeNumber(t.d) ?? 0) === 0 && (r ?? 0) === 0 && (safeNumber(t.Q) ?? 0) === 0) return false
  return metrics?.peakValley?.value !== null && metrics?.peakValley?.value !== undefined
}
