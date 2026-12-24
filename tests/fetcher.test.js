import test from 'node:test'
import assert from 'node:assert/strict'
import {
  PlatformError,
  createPlatformClient,
  mergePayloads,
  normalizeBucket,
  normalizeUsage,
  parseAmountPayload,
  parseCostPayload,
} from '../src/fetcher.js'
import { fakeRow, localMs, makeFakePlatform } from './helpers.js'

const T = localMs('2026-12-24', 10) / 1000

function amountPayload(buckets, bucket = '1h') {
  return { code: 0, msg: '', data: { biz_data: { bucket, series: [{ model: 'deepseek-chat', buckets }] } } }
}

function costPayload(buckets, currency = 'CNY', bucket = '1h') {
  return { code: 0, msg: '', data: { biz_data: { bucket, data: [{ currency, series: [{ buckets }] }] } } }
}

test('amount payload sums multiple models/series and keeps request counts', () => {
  const payload = amountPayload([
    { time: T, usage: { PROMPT_CACHE_HIT_TOKEN: '100', PROMPT_CACHE_MISS_TOKEN: 200, RESPONSE_TOKEN: 50, REQUEST: 3 } },
  ])
  payload.data.biz_data.series.push({
    model: 'deepseek-reasoner',
    buckets: [{ time: T, usage: { PROMPT_CACHE_HIT_TOKEN: 10, PROMPT_CACHE_MISS_TOKEN: 20, RESPONSE_TOKEN: 5, REQUEST: 2 } }],
  })
  const parsed = parseAmountPayload(payload)
  assert.equal(parsed.bucket, 3600)
  const row = parsed.rows.get(T * 1000)
  assert.deepEqual({ a: row.a, b: row.b, c: row.c, d: row.d, Q: row.Q }, { a: 110, b: 220, c: 55, d: 385, Q: 5 })
})

test('missing REQUEST stays null (N/A) while token fields still parse', () => {
  const parsed = parseAmountPayload(amountPayload([
    { time: T, usage: { PROMPT_CACHE_HIT_TOKEN: 100, PROMPT_CACHE_MISS_TOKEN: 200, RESPONSE_TOKEN: 50 } },
  ]))
  assert.equal(parsed.rows.get(T * 1000).Q, null)
  assert.equal(parsed.rows.get(T * 1000).Q, null)
  assert.equal(normalizeUsage({}).Q, null)
  assert.equal(normalizeUsage({ REQUEST: '0' }).Q, 0)
  const partial = parseAmountPayload(amountPayload([
    { time: T, usage: { PROMPT_CACHE_HIT_TOKEN: 100, REQUEST: 2 } },
    { time: T, usage: { PROMPT_CACHE_HIT_TOKEN: 100 } },
  ]))
  assert.equal(partial.rows.get(T * 1000).Q, null, 'one bucket without REQUEST makes the merged bucket unknown')
})

test('unknown-only usage fields are rejected instead of silently becoming zero', () => {
  assert.throws(
    () => normalizeUsage({ SOME_NEW_TOKEN_NAME: 999 }),
    (error) => error instanceof PlatformError && error.kind === 'schema' && /无法识别/.test(error.message),
  )
})

test('cost payload sums currency groups/series and rejects non-CNY', () => {
  const payload = costPayload([{ time: T, cost: '0.12' }, { time: T + 3600, cost: 0.03 }])
  payload.data.biz_data.data[0].series.push({ model: 'x', buckets: [{ time: T, cost: 0.08 }] })
  const parsed = parseCostPayload(payload)
  assert.equal(parsed.currency, 'CNY')
  assert.equal(parsed.bucketCount, 3)
  assert.ok(Math.abs(parsed.rows.get(T * 1000) - 0.2) < 1e-12)
  assert.throws(() => parseCostPayload(costPayload([{ time: T, cost: 1 }], 'USD')), /非人民币/)
  assert.throws(() => parseCostPayload({ code: 0, data: { biz_data: {} } }), /没有任何有效费用桶|费用响应/)
})

test('business failures nested in data.biz_code are surfaced instead of misreported as a schema change', () => {
  const envelope = { code: 0, msg: '', data: { biz_code: 1, biz_msg: 'INVALID_PARAM', biz_data: null, biz_toast: { content: '导出数据失败，请稍后重试' } }, toast: null }
  for (const parser of [parseAmountPayload, parseCostPayload]) {
    assert.throws(
      () => parser(envelope),
      (error) => error instanceof PlatformError && error.kind === 'api' && error.code === 1 && /INVALID_PARAM/.test(error.message),
    )
  }
  assert.throws(
    () => parseAmountPayload({ code: 0, msg: '', data: { biz_code: 0, biz_msg: '', biz_data: null } }),
    /缺少 biz_data/,
  )
})

test('mergePayloads maps bucket timestamps to local date/hour and rejects mismatched granules', () => {
  const amount = parseAmountPayload(amountPayload([{ time: T, usage: { PROMPT_CACHE_HIT_TOKEN: 100, PROMPT_CACHE_MISS_TOKEN: 200, RESPONSE_TOKEN: 50, REQUEST: 3 } }]))
  const cost = parseCostPayload(costPayload([{ time: T, cost: 0.2 }]))
  const merged = mergePayloads({
    amount,
    cost,
    requestedBucket: 3600,
    offsetMinutes: 480,
    startMs: localMs('2026-12-24', 0),
    endMs: localMs('2026-12-25', 0),
  })
  assert.equal(merged.rows.length, 1)
  assert.equal(merged.rows[0].date, '2026-12-24')
  assert.equal(merged.rows[0].hour, 10)
  assert.equal(merged.rows[0].d, 350)
  assert.equal(merged.rows[0].R, 0.2)
  assert.throws(
    () => mergePayloads({ amount, cost: parseCostPayload(costPayload([{ time: T, cost: 0.2 }], 'CNY', '1d')), requestedBucket: 3600, offsetMinutes: 480, startMs: localMs('2026-12-24'), endMs: localMs('2026-12-25') }),
    /分桶粒度不符/,
  )
  const emptyCost = { bucket: 3600, rows: new Map(), currency: 'CNY', bucketCount: 0 }
  assert.throws(
    () => mergePayloads({ amount, cost: emptyCost, requestedBucket: 3600, offsetMinutes: 480, startMs: localMs('2026-12-24'), endMs: localMs('2026-12-25') }),
    /没有任何有效费用桶/,
  )
  assert.equal(normalizeBucket('1d'), 86400)
  assert.equal(normalizeBucket('hourly'), 3600)
  assert.equal(normalizeBucket(undefined), null)
  assert.throws(() => normalizeBucket('5m'), /未知分桶粒度/)
})

test('client builds the documented request and returns hourly rows for a range', async () => {
  const fake = makeFakePlatform({
    hourly: (date, hour) => fakeRow({ a: 1000 + hour, b: 500, c: 250 + hour, Q: 2, R: 0.2 }),
  })
  const client = createPlatformClient({
    fetchImpl: fake.fetchImpl,
    baseUrl: 'https://platform.deepseek.com',
    offsetMinutes: 480,
    maxRetries: 0,
    minRequestGapMs: 0,
    retryDelayMs: 0,
  })
  const result = await client.fetchBuckets({
    token: 'unit-test-token',
    startMs: localMs('2026-12-24', 0),
    endMs: localMs('2026-12-24', 3),
    bucketSeconds: 3600,
  })
  assert.equal(result.rows.length, 3)
  assert.deepEqual(result.rows.map((r) => r.hour), [0, 1, 2])
  assert.equal(result.rows[0].date, '2026-12-24')
  assert.equal(result.rows[0].a, 1000)
  assert.equal(result.rows[0].Q, 2)
  assert.ok(Math.abs(result.rows[0].R - 0.2) < 1e-12)
  assert.equal(fake.calls.length, 2)
  for (const call of fake.calls) {
    assert.equal(call.tz, '28800')
    assert.equal(call.bucketParam, '3600')
    assert.equal(call.startMs, localMs('2026-12-24', 0))
    assert.equal(call.endMs, localMs('2026-12-24', 3))
    assert.equal(call.authorization, 'Bearer unit-test-token')
    assert.equal(call.pathname.startsWith('/api/v0/usage/by_api_key/'), true)
  }
  assert.equal(fake.calls[0].pathname.endsWith('/amount'), true)
  assert.equal(fake.calls[1].pathname.endsWith('/cost'), true)
})

test('daily buckets use the same contract and map to hour 0 of each local date', async () => {
  const fake = makeFakePlatform({ daily: (date) => fakeRow({ a: 100, b: 20, c: 10, Q: 5, R: 0.3 }) })
  const client = createPlatformClient({
    fetchImpl: fake.fetchImpl,
    maxRetries: 0,
    minRequestGapMs: 0,
  })
  const result = await client.fetchBuckets({
    token: 'unit-test-token',
    startMs: localMs('2026-12-30', 0),
    endMs: localMs('2027-01-01', 0),
    bucketSeconds: 86400,
  })
  assert.deepEqual(result.rows.map((r) => [r.date, r.hour]), [['2026-12-30', 0], ['2026-12-31', 0]])
  assert.equal(fake.calls[0].bucketParam, '86400')
})

test('a daily request accepts an hourly platform response and aggregates by local date', () => {
  const t22 = localMs('2026-12-24', 22) / 1000
  const t23 = localMs('2026-12-24', 23) / 1000
  const t25 = localMs('2026-12-25', 0) / 1000
  const amount = parseAmountPayload(amountPayload([
    { time: t22, usage: { PROMPT_CACHE_HIT_TOKEN: 100, PROMPT_CACHE_MISS_TOKEN: 200, RESPONSE_TOKEN: 50, REQUEST: 2 } },
    { time: t23, usage: { PROMPT_CACHE_HIT_TOKEN: 10, PROMPT_CACHE_MISS_TOKEN: 20, RESPONSE_TOKEN: 5 } },
    { time: t25, usage: { PROMPT_CACHE_HIT_TOKEN: 1, PROMPT_CACHE_MISS_TOKEN: 2, RESPONSE_TOKEN: 3, REQUEST: 4 } },
  ], '1h'))
  const cost = parseCostPayload(costPayload([
    { time: t22, cost: 0.12 },
    { time: t23, cost: 0.08 },
    { time: t25, cost: 0.5 },
  ], 'CNY', '1h'))
  const merged = mergePayloads({
    amount,
    cost,
    requestedBucket: 86400,
    offsetMinutes: 480,
    startMs: localMs('2026-12-24', 0),
    endMs: localMs('2026-12-26', 0),
  })
  assert.deepEqual(
    merged.rows.map((r) => [r.date, r.hour, r.a, r.b, r.c, r.d, r.Q, Math.round(r.R * 100)]),
    [
      ['2026-12-24', 0, 110, 220, 55, 385, null, 20],
      ['2026-12-25', 0, 1, 2, 3, 6, 4, 50],
    ],
  )
  assert.throws(
    () => mergePayloads({
      amount,
      cost: parseCostPayload(costPayload([{ time: t22, cost: 0.2 }], 'CNY', '1d')),
      requestedBucket: 86400,
      offsetMinutes: 480,
      startMs: localMs('2026-12-24', 0),
      endMs: localMs('2026-12-25', 0),
    }),
    /分桶粒度不一致/,
  )
})

test('transient HTTP 500 is retried once, then succeeds', async () => {
  let first = true
  const fake = makeFakePlatform({
    onRequest() {
      if (first) {
        first = false
        return { status: 500, body: { code: 500 } }
      }
      return null
    },
  })
  const client = createPlatformClient({
    fetchImpl: fake.fetchImpl,
    maxRetries: 1,
    minRequestGapMs: 0,
    retryDelayMs: 0,
  })
  const result = await client.fetchBuckets({
    token: 'unit-test-token',
    startMs: localMs('2026-12-24', 0),
    endMs: localMs('2026-12-24', 1),
    bucketSeconds: 3600,
  })
  assert.equal(result.rows.length, 1)
  assert.equal(fake.calls.length, 3, 'amount fails once, amount retry succeeds, cost succeeds')
})

test('auth/business errors are not retried, never echo the token, and invalid data is rejected', async () => {
  let calls = 0
  const token = 'super-secret-token-value'
  const fake = makeFakePlatform({
    onRequest() {
      calls += 1
      return { status: 200, body: { code: 40002, msg: 'token expired' } }
    },
  })
  const client = createPlatformClient({
    fetchImpl: fake.fetchImpl,
    maxRetries: 3,
    minRequestGapMs: 0,
    retryDelayMs: 0,
  })
  await assert.rejects(
    () => client.fetchBuckets({ token, startMs: localMs('2026-12-24', 0), endMs: localMs('2026-12-24', 1), bucketSeconds: 3600 }),
    (error) => error instanceof PlatformError && error.kind === 'auth' && !error.message.includes(token),
  )
  assert.equal(calls, 1)

  const redirectFake = makeFakePlatform({
    onRequest() {
      return { status: 302, body: {} }
    },
  })
  const redirectClient = createPlatformClient({ fetchImpl: redirectFake.fetchImpl, maxRetries: 0, minRequestGapMs: 0 })
  await assert.rejects(
    () => redirectClient.requestJson('/x', token),
    (error) => error instanceof PlatformError && error.kind === 'http' && !error.message.includes(token),
  )
  assert.equal(redirectFake.calls.length, 1)
})

test('network failures are retried and sanitized; non-JSON WAF pages fail as schema errors', async () => {
  let attempts = 0
  const fake = makeFakePlatform({
    async onRequest() {
      attempts += 1
      if (attempts === 1) throw new Error('socket hang up')
      return null
    },
  })
  const client = createPlatformClient({ fetchImpl: fake.fetchImpl, maxRetries: 1, retryDelayMs: 0, minRequestGapMs: 0 })
  const result = await client.fetchBuckets({ token: 'unit-test-token', startMs: localMs('2026-12-24', 0), endMs: localMs('2026-12-24', 1), bucketSeconds: 3600 })
  assert.equal(result.rows.length, 1)
  const htmlFetch = async () => new Response('<html>WAF challenge</html>', { status: 200 })
  const htmlClient = createPlatformClient({ fetchImpl: htmlFetch, maxRetries: 0, minRequestGapMs: 0 })
  await assert.rejects(() => htmlClient.requestJson('/x', 'unit-test-token'), /没有返回 JSON/)
})
