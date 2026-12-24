import { dateKeyToMs, msToParts, addDays } from '../src/time.js'

export const OFFSET = 480
export function localMs(date, hour = 0) {
  return dateKeyToMs(date, OFFSET) + hour * 3_600_000
}

export function fakeRow(overrides = {}) {
  return { a: 0, b: 0, c: 0, Q: 1, R: 0.1, ...overrides }
}

/**
 * A fake platform HTTP server for fetcher/service tests.
 * hourly(date, hour) and daily(date) return {a,b,c,Q,R}.
 * onRequest(info) may throw or return { status, body } to override behavior.
 */
export function makeFakePlatform({ hourly = () => fakeRow(), daily = () => fakeRow(), onRequest = null, hourlyOnDaily = false } = {}) {
  const calls = []
  async function fetchImpl(url, init = {}) {
    const parsed = new URL(String(url))
    const params = parsed.searchParams
    const bucket = Number(params.get('bucket'))
    const startMs = Number(params.get('start')) * 1000
    const endMs = Number(params.get('end')) * 1000
    const isCost = parsed.pathname.endsWith('/cost')
    const call = {
      pathname: parsed.pathname,
      bucket,
      startMs,
      endMs,
      bucketParam: params.get('bucket'),
      tz: params.get('tz'),
      authorization: init.headers?.Authorization,
      calls: calls.length,
    }
    calls.push(call)
    if (typeof onRequest === 'function') {
      const override = await onRequest(call)
      if (override) {
        const text = override.body !== undefined ? JSON.stringify(override.body) : JSON.stringify({ code: 500 })
        return new Response(text, { status: override.status ?? 200, headers: { 'content-type': 'application/json' } })
      }
    }
    const amountBuckets = []
    const costBuckets = []
    const responseBucket = hourlyOnDaily && bucket === 86400 ? 3600 : bucket
    const step = responseBucket === 86400 ? 86_400_000 : 3_600_000
    for (let t = startMs; t < endMs; t += step) {
      const parts = msToParts(t, OFFSET)
      const row = responseBucket === 86400 ? daily(parts.date) : hourly(parts.date, parts.hour)
      if (!row) continue
      const time = Math.floor(t / 1000)
      if (!isCost) {
        if ((row.a ?? 0) + (row.b ?? 0) + (row.c ?? 0) > 0 || (row.Q ?? 0) > 0 || row.includeZero === true) {
          const usage = {
            PROMPT_CACHE_HIT_TOKEN: String(row.a ?? 0),
            PROMPT_CACHE_MISS_TOKEN: row.b ?? 0,
            RESPONSE_TOKEN: row.c ?? 0,
          }
          if (row.Q !== null && row.Q !== undefined) usage.REQUEST = row.Q
          if (row.extraUsage) Object.assign(usage, row.extraUsage)
          amountBuckets.push({ time, usage })
        }
      } else if ((row.R ?? 0) > 0) {
        costBuckets.push({ time, cost: row.R })
      }
    }
    const payload = isCost
      ? {
          code: 0,
          msg: '',
          data: {
            biz_data: {
              bucket: responseBucket === 86400 ? '1d' : '1h',
              data: [{ currency: 'CNY', series: [{ model: 'deepseek-chat', buckets: costBuckets }] }],
            },
          },
        }
      : {
          code: 0,
          msg: '',
          data: {
            biz_data: {
              bucket: responseBucket === 86400 ? '1d' : '1h',
              series: [{ model: 'deepseek-chat', buckets: amountBuckets }],
            },
          },
        }
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }
  return { fetchImpl, calls }
}

export function sampleDay(hour) {
  // Deterministic non-zero hourly usage: a=1000, b=500, c=250, Q=2, R=0.2 for every hour
  return fakeRow({ a: 1000 + hour, b: 500, c: 250 + hour, Q: 2, R: 0.2 })
}

export function sampleDaily(date) {
  return fakeRow({ a: 10_000, b: 5000, c: 2000, Q: 24, R: 2.4 })
}

export function rangeSum(fromDate, toDate) {
  // helper for tests: inclusive count check
  const out = []
  let d = fromDate
  while (d <= toDate) {
    out.push(d)
    d = addDays(d, 1)
  }
  return out
}
