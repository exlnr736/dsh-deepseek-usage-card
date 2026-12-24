// DeepSeek platform private usage API client. Only platform.deepseek.com is
// contacted (unless a test injects baseUrl/fetchImpl). No LLM endpoints.

import { HOUR_MS, msToParts } from './time.js'

export const DEFAULT_BASE_URL = 'https://platform.deepseek.com'
export const AMOUNT_PATH = '/api/v0/usage/by_api_key/amount'
export const COST_PATH = '/api/v0/usage/by_api_key/cost'
export const MAX_BODY_BYTES = 8 * 1024 * 1024

export class PlatformError extends Error {
  constructor(message, info = {}) {
    super(message)
    this.name = 'PlatformError'
    this.kind = info.kind ?? 'error'
    this.status = info.status ?? null
    this.code = info.code ?? null
    this.retryable = info.retryable === true
  }
}

const HIT_KEYS = ['PROMPT_CACHE_HIT_TOKEN', 'PROMPT_CACHE_HIT_TOKENS', 'INPUT_CACHE_HIT_TOKENS', 'input_cache_hit_tokens', 'CACHE_HIT_TOKENS']
const MISS_KEYS = ['PROMPT_CACHE_MISS_TOKEN', 'PROMPT_CACHE_MISS_TOKENS', 'INPUT_CACHE_MISS_TOKENS', 'input_cache_miss_tokens', 'CACHE_MISS_TOKENS']
const OUTPUT_KEYS = ['RESPONSE_TOKEN', 'COMPLETION_TOKEN', 'OUTPUT_TOKENS', 'output_tokens', 'COMPLETION_TOKENS']
const REQUEST_KEYS = ['REQUEST', 'REQUEST_COUNT', 'requests', 'request_count']
const TOTAL_KEYS = ['TOTAL_TOKEN', 'TOTAL_TOKENS', 'total_tokens', 'TOTAL']
const KNOWN_KEYS = new Set([
  ...HIT_KEYS,
  ...MISS_KEYS,
  ...OUTPUT_KEYS,
  ...REQUEST_KEYS,
  ...TOTAL_KEYS,
  'PROMPT_TOKENS',
  'PROMPT_TOKENS_TOTAL',
  'INPUT_TOKENS',
  'FUNCTION_CALL',
  'FUNCTION_CALLS',
  'REASONING_TOKENS',
])

function readNumericField(object, keys) {
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(object, key)) continue
    const value = object[key]
    if (value === null || value === undefined || value === '') return { present: true, value: null }
    const n = typeof value === 'number' ? value : Number(value)
    if (!Number.isFinite(n) || n < 0) {
      throw new PlatformError(`平台用量字段 ${key} 的值无效`, { kind: 'schema' })
    }
    return { present: true, value: n }
  }
  return { present: false, value: null }
}

/**
 * Normalize one dashboard usage object. Unknown-only objects are rejected so a
 * schema change does not silently turn into zero usage; absent request counts
 * stay null (shown as N/A) rather than being invented.
 */
export function normalizeUsage(usage) {
  if (usage === null || usage === undefined) {
    return { a: 0, b: 0, c: 0, d: 0, Q: 0, hasTokens: false, hasRequestField: false }
  }
  if (typeof usage !== 'object' || Array.isArray(usage)) {
    throw new PlatformError('平台用量字段结构异常', { kind: 'schema' })
  }
  const keys = Object.keys(usage)
  const tokenFieldPresent = keys.some((k) => HIT_KEYS.includes(k) || MISS_KEYS.includes(k) || OUTPUT_KEYS.includes(k))
  const unknown = keys.filter((k) => !KNOWN_KEYS.has(k))
  if (!tokenFieldPresent && unknown.length > 0) {
    throw new PlatformError(`无法识别的平台用量字段: ${unknown.slice(0, 4).join(', ')}`, { kind: 'schema' })
  }
  const hit = readNumericField(usage, HIT_KEYS)
  const miss = readNumericField(usage, MISS_KEYS)
  const out = readNumericField(usage, OUTPUT_KEYS)
  const req = readNumericField(usage, REQUEST_KEYS)
  const total = readNumericField(usage, TOTAL_KEYS)
  const a = hit.value ?? 0
  const b = miss.value ?? 0
  const c = out.value ?? 0
  const d = total.present && total.value !== null ? total.value : a + b + c
  return {
    a,
    b,
    c,
    d,
    Q: req.present ? req.value : null,
    hasTokens: tokenFieldPresent,
    hasRequestField: req.present,
  }
}

export function normalizeBucket(value) {
  if (value === null || value === undefined || value === '') return null
  const text = String(value).trim().toLowerCase()
  if (text === '1h' || text === 'hour' || text === 'hourly' || text === '3600') return 3600
  if (text === '1d' || text === 'day' || text === 'daily' || text === '86400') return 86400
  if (text === '1w' || text === 'week' || text === 'weekly' || text === '604800') return 604800
  throw new PlatformError(`平台返回了未知分桶粒度: ${text}`, { kind: 'schema' })
}

function bucketTimeMs(raw) {
  const value = Number(raw)
  if (!Number.isFinite(value) || value <= 0) throw new PlatformError('平台返回了无效时间桶', { kind: 'schema' })
  // References document seconds; tolerate milliseconds defensively.
  return Math.abs(value) > 1e11 ? value : value * 1000
}

function bucketTimeOf(bucket) {
  return bucket?.time ?? bucket?.timestamp ?? bucket?.start_time ?? bucket?.startTime
}

function checkPayloadCode(payload) {
  if (!payload || typeof payload !== 'object') throw new PlatformError('平台返回内容不是 JSON 对象', { kind: 'schema' })
  if (payload.code !== undefined && Number(payload.code) !== 0) {
    const code = payload.code
    const message = String(payload.msg ?? payload.message ?? '').slice(0, 200)
    if (Number(code) === 40002 || Number(code) === 40003) {
      throw new PlatformError('平台登录已过期，请重新获取 userToken', { kind: 'auth', code })
    }
    throw new PlatformError(`平台接口返回错误（code ${String(code)}）${message ? '：' + message : ''}`, { kind: 'api', code })
  }
  // The platform wraps business failures inside HTTP 200 / code 0:
  // data.biz_code != 0 with biz_data == null (for example INVALID_PARAM).
  const data = payload.data
  if (data && typeof data === 'object' && data.biz_code !== undefined && Number(data.biz_code) !== 0) {
    const code = data.biz_code
    const message = String(data.biz_msg ?? data.biz_toast?.content ?? '').slice(0, 200)
    throw new PlatformError(
      `平台接口业务错误（${String(code)}）${message ? '：' + message : ''}`,
      { kind: 'api', code },
    )
  }
}

/** Parse an amount payload into per-timestamp usage rows. Returns zeros included. */
export function parseAmountPayload(payload) {
  checkPayloadCode(payload)
  const biz = payload.data?.biz_data
  if (!biz || typeof biz !== 'object' || !Array.isArray(biz.series)) {
    throw new PlatformError('平台用量响应缺少 biz_data.series（无数据或接口结构已变化）', { kind: 'schema' })
  }
  const bucket = normalizeBucket(biz.bucket)
  const byTime = new Map()
  for (const series of biz.series) {
    if (!series || !Array.isArray(series.buckets)) continue
    for (const b of series.buckets) {
      const timeMs = bucketTimeMs(bucketTimeOf(b))
      const u = normalizeUsage(b.usage)
      let current = byTime.get(timeMs)
      if (!current) {
        current = { timeMs, a: 0, b: 0, c: 0, d: 0, Q: null, hasQ: true }
        byTime.set(timeMs, current)
      }
      current.a += u.a
      current.b += u.b
      current.c += u.c
      current.d += u.d
      if (u.Q === null) current.hasQ = false
      else current.Q = (current.Q ?? 0) + u.Q
    }
  }
  for (const row of byTime.values()) if (!row.hasQ) row.Q = null
  return { bucket, rows: byTime }
}

/**
 * Parse a cost payload. Expects biz_data.data[] groups with currency and
 * series[].buckets[].cost. Only CNY (yuan) is accepted.
 */
export function parseCostPayload(payload) {
  checkPayloadCode(payload)
  const biz = payload.data?.biz_data
  if (!biz || typeof biz !== 'object') {
    throw new PlatformError('平台费用响应结构已变化（缺少 biz_data）', { kind: 'schema' })
  }
  if (!Array.isArray(biz.data) && !Array.isArray(biz.series)) {
    throw new PlatformError('平台费用响应结构已变化（缺少 biz_data.data）', { kind: 'schema' })
  }
  const groups = Array.isArray(biz.data)
    ? biz.data
    : Array.isArray(biz.series)
      ? [{ currency: biz.currency, series: biz.series }]
      : []
  const byTime = new Map()
  let currency = null
  let bucketCount = 0
  for (const group of groups) {
    if (!group || typeof group !== 'object') continue
    const groupCurrency = group.currency ? String(group.currency) : null
    if (groupCurrency) {
      if (currency === null) currency = groupCurrency
      if (groupCurrency !== currency || groupCurrency !== 'CNY') {
        throw new PlatformError(`平台返回了非人民币费用币种（${groupCurrency}），无法按元汇总`, { kind: 'schema' })
      }
    }
    for (const series of Array.isArray(group.series) ? group.series : []) {
      if (!series || !Array.isArray(series.buckets)) continue
      for (const b of series.buckets) {
        const timeMs = bucketTimeMs(bucketTimeOf(b))
        const raw = b.cost ?? b.amount ?? b.total
        const cost = typeof raw === 'number' ? raw : Number(raw)
        if (!Number.isFinite(cost) || cost < 0) {
          throw new PlatformError('平台费用桶缺少有效的 cost 字段', { kind: 'schema' })
        }
        byTime.set(timeMs, (byTime.get(timeMs) ?? 0) + cost)
        bucketCount += 1
      }
    }
  }
  return { bucket: normalizeBucket(biz.bucket), rows: byTime, currency: currency ?? 'CNY', bucketCount }
}

function hasAmountActivity(amountByTime) {
  for (const row of amountByTime.values()) {
    if (row.a + row.b + row.c > 0 || (row.Q ?? 0) > 0) return true
  }
  return false
}

/**
 * Merge amount and cost rows, map timestamps to local calendar cells, and
 * validate that the two payloads describe the same buckets.
 */
export function mergePayloads({ amount, cost, requestedBucket, offsetMinutes = 480, startMs, endMs }) {
  const acceptable = (actual) =>
    actual === null ||
    requestedBucket === null ||
    actual === requestedBucket ||
    // Recent days may be served as hourly buckets even when daily was requested.
    (requestedBucket === 86400 && actual === 3600)
  if (!acceptable(amount.bucket)) {
    throw new PlatformError(`用量响应分桶粒度不符（期望 ${requestedBucket}，实际 ${amount.bucket}）`, { kind: 'schema' })
  }
  if (!acceptable(cost.bucket)) {
    throw new PlatformError(`费用响应分桶粒度不符（期望 ${requestedBucket}，实际 ${cost.bucket}）`, { kind: 'schema' })
  }
  if (amount.bucket !== null && cost.bucket !== null && amount.bucket !== cost.bucket) {
    throw new PlatformError(`用量与费用响应分桶粒度不一致（用量 ${amount.bucket}，费用 ${cost.bucket}）`, { kind: 'schema' })
  }
  const activity = hasAmountActivity(amount.rows)
  if (activity) {
    if (cost.bucketCount === 0) {
      throw new PlatformError('费用响应没有任何有效费用桶，已拒绝写入以免产生错误金额', { kind: 'schema' })
    }
    const overlap = [...amount.rows.keys()].some((t) => cost.rows.has(t))
    if (!overlap) {
      throw new PlatformError('用量与费用的时间桶没有交集，已拒绝写入', { kind: 'schema' })
    }
  }
  const allTimes = [...new Set([...amount.rows.keys(), ...cost.rows.keys()])].sort((a, b) => a - b)
  const rawRows = []
  for (const timeMs of allTimes) {
    if (timeMs < startMs || timeMs >= endMs) continue
    const p = msToParts(timeMs, offsetMinutes)
    if (p.minute !== 0) throw new PlatformError('时间桶未对齐到整点', { kind: 'schema' })
    const usage = amount.rows.get(timeMs) ?? { a: 0, b: 0, c: 0, d: 0, Q: 0 }
    const R = cost.rows.get(timeMs) ?? 0
    rawRows.push({
      timeMs,
      date: p.date,
      hour: p.hour,
      a: usage.a,
      b: usage.b,
      c: usage.c,
      d: usage.d,
      Q: usage.Q,
      R,
    })
  }
  const hourlyFallback = requestedBucket === 86400 && (amount.bucket === 3600 || cost.bucket === 3600)
  if (hourlyFallback) {
    const byDate = new Map()
    for (const row of rawRows) {
      let agg = byDate.get(row.date)
      if (!agg) {
        agg = {
          timeMs: row.timeMs - row.hour * HOUR_MS,
          date: row.date,
          hour: 0,
          a: 0, b: 0, c: 0, d: 0, Q: 0, R: 0,
          hasQ: true,
        }
        byDate.set(row.date, agg)
      }
      agg.a += row.a
      agg.b += row.b
      agg.c += row.c
      agg.d += row.d
      agg.R += row.R
      if (row.Q === null) agg.hasQ = false
      else agg.Q += row.Q
    }
    const rows = [...byDate.values()].map(({ hasQ, ...row }) => ({ ...row, Q: hasQ ? row.Q : null }))
    return { rows, currency: cost.currency || 'CNY' }
  }
  const rows = rawRows.map((row) => ({ ...row, hour: requestedBucket === 86400 ? 0 : row.hour }))
  return { rows, currency: cost.currency || 'CNY' }
}

function errorMessage(error) {
  if (!error) return 'unknown error'
  if (error.name === 'TimeoutError' || error.name === 'AbortError') return '请求超时'
  return error.message ? String(error.message).slice(0, 200) : '网络请求失败'
}

/**
 * @param {object} options
 * @param {typeof fetch} [options.fetchImpl]
 * @param {string} [options.baseUrl]
 * @param {number} [options.offsetMinutes]
 * @param {number} [options.timeoutMs]
 * @param {number} [options.maxRetries]
 * @param {number} [options.retryDelayMs]
 * @param {number} [options.minRequestGapMs]
 * @param {{info?:Function,warn?:Function,error?:Function}} [options.logger]
 */
export function createPlatformClient(options = {}) {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const baseUrl = String(options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '')
  const offsetMinutes = Number.isFinite(options.offsetMinutes) ? options.offsetMinutes : 480
  const timeoutMs = Math.max(1000, Number(options.timeoutMs) || 15000)
  const maxRetries = Math.max(0, Math.min(3, Number.isFinite(options.maxRetries) ? options.maxRetries : 1))
  const retryDelayMs = Math.max(0, Number(options.retryDelayMs ?? 700))
  const minRequestGapMs = Math.max(0, Number(options.minRequestGapMs ?? 200))
  const logger = options.logger ?? console
  const userAgent =
    options.userAgent ??
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
  if (typeof fetchImpl !== 'function') throw new Error('fetch is not available in this runtime')

  let lastRequestFinishedAt = 0
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

  async function throttle() {
    const wait = lastRequestFinishedAt + minRequestGapMs - Date.now()
    if (wait > 0) await sleep(wait)
  }

  async function requestOnce(pathWithQuery, token) {
    await throttle()
    let response
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      response = await fetchImpl(`${baseUrl}${pathWithQuery}`, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json, text/plain, */*',
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
          'User-Agent': userAgent,
          Origin: baseUrl,
          Referer: `${baseUrl}/usage`,
        },
      })
    } catch (error) {
      throw new PlatformError(
        controller.signal.aborted ? '平台接口请求超时' : `平台接口网络请求失败：${errorMessage(error)}`,
        { kind: controller.signal.aborted ? 'timeout' : 'network', retryable: true },
      )
    } finally {
      clearTimeout(timer)
      lastRequestFinishedAt = Date.now()
    }
    const status = Number(response?.status ?? 0)
    if (status >= 300 && status < 400) {
      throw new PlatformError(`平台接口发生重定向（HTTP ${status}），已停止以避免凭据外传`, { kind: 'http', status })
    }
    if (status === 401 || status === 403) {
      throw new PlatformError('平台鉴权失败，请重新获取 userToken', { kind: 'auth', status })
    }
    if (status === 429 || status >= 500) {
      throw new PlatformError(`平台接口暂时不可用（HTTP ${status}）`, { kind: 'http', status, retryable: true })
    }
    if (status < 200 || status >= 300) {
      throw new PlatformError(`平台接口返回 HTTP ${status}`, { kind: 'http', status })
    }
    const declared = Number(response.headers?.get?.('content-length'))
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      throw new PlatformError('平台响应过大，已拒绝读取', { kind: 'schema' })
    }
    let text
    try {
      text = await response.text()
    } catch (error) {
      throw new PlatformError(`读取平台响应失败：${errorMessage(error)}`, { kind: 'network', retryable: true })
    }
    if (text.length > MAX_BODY_BYTES) throw new PlatformError('平台响应过大，已拒绝读取', { kind: 'schema' })
    try {
      return JSON.parse(text)
    } catch {
      throw new PlatformError('平台接口没有返回 JSON（可能被 WAF 拦截）', { kind: 'schema' })
    }
  }

  async function requestJson(pathWithQuery, token) {
    let lastError
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        return await requestOnce(pathWithQuery, token)
      } catch (error) {
        lastError = error instanceof PlatformError ? error : new PlatformError(errorMessage(error), { kind: 'network', retryable: true })
        if (!lastError.retryable || attempt >= maxRetries) throw lastError
        await sleep(retryDelayMs * (attempt + 1))
      }
    }
    throw lastError
  }

  async function fetchBuckets({ token, startMs, endMs, bucketSeconds }) {
    if (typeof token !== 'string' || token === '') {
      throw new PlatformError('未配置平台 userToken', { kind: 'auth' })
    }
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
      return { startMs, endMs, bucketSeconds, rows: [], currency: 'CNY', bucket: null }
    }
    if (bucketSeconds !== 3600 && bucketSeconds !== 86400) {
      throw new Error('bucketSeconds must be 3600 or 86400')
    }
    const params = new URLSearchParams({
      start: String(Math.floor(startMs / 1000)),
      end: String(Math.ceil(endMs / 1000)),
      tz: String(offsetMinutes * 60),
      bucket: String(bucketSeconds),
    })
    const query = `?${params.toString()}`
    const amountPayload = await requestJson(`${AMOUNT_PATH}${query}`, token)
    const parsedAmount = parseAmountPayload(amountPayload)
    const costPayload = await requestJson(`${COST_PATH}${query}`, token)
    const parsedCost = parseCostPayload(costPayload)
    const merged = mergePayloads({
      amount: parsedAmount,
      cost: parsedCost,
      requestedBucket: bucketSeconds,
      offsetMinutes,
      startMs,
      endMs,
    })
    return {
      startMs,
      endMs,
      bucketSeconds,
      rows: merged.rows,
      currency: merged.currency,
      bucket: parsedAmount.bucket ?? parsedCost.bucket ?? null,
    }
  }

  return {
    baseUrl,
    offsetMinutes,
    fetchBuckets,
    requestJson,
  }
}
