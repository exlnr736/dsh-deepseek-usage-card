// Application service shared by the Host routes and tests. One service per
// plugin activation. It owns the single scheduler timer and a single-flight pull.

import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { randomBytes } from 'node:crypto'
import {
  DEFAULT_DECIMALS,
  METRIC_DEFS,
  normalizeDecimals,
} from './calculator.js'
import {
  ALLOWED_INTERVAL_HOURS,
  MAX_TIMER_DELAY_MS,
  cutoffFor,
  nextScheduledAt,
} from './scheduler.js'
import {
  DAY_MS,
  DEFAULT_OFFSET_MINUTES,
  HOUR_MS,
  addDays,
  dateKeyToMs,
  endOfMonth,
  formatDateTime,
  msToParts,
} from './time.js'
import {
  aggregateRange,
  isZeroRecord,
  latestCoverageWatermark,
  latestDailyCovered,
  mergeCoverage,
} from './aggregator.js'
import { buildDashboardView } from './reports.js'
import { createPlatformClient, PlatformError } from './fetcher.js'
import { atomicWriteJson, createStore, readJsonFile } from './storage.js'

export const DATA_DIR_NAME = 'deepseek-usage'
export const DEFAULT_CONFIG = Object.freeze({
  intervalHours: 6,
  decimals: { ...DEFAULT_DECIMALS },
  weekStart: 1,
  timezoneOffsetMinutes: DEFAULT_OFFSET_MINUTES,
  budgetEnabled: false,
  dailyBudget: null,
  monthlyBudget: null,
  peakValleyCapPercent: 2000,
  initialBackfillDays: 30,
  timeoutMs: 15000,
  maxRetries: 1,
})

function freshDefaultConfig() {
  return { ...DEFAULT_CONFIG, decimals: { ...DEFAULT_DECIMALS } }
}

function defaultMeta() {
  return {
    version: 1,
    lastPullTime: null,
    lastSuccessAt: null,
    lastError: null,
    currency: 'CNY',
    lastPullReason: null,
  }
}

export function defaultDataDir(env = process.env) {
  const home = env.DSH_HOME || join(homedir(), '.dsh')
  return join(home, 'plugins', DATA_DIR_NAME)
}

function finiteNonNegative(value) {
  if (value === null || value === undefined || value === '') return null
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) && n >= 0 ? n : Number.NaN
}

/**
 * Validate a config patch against the current config. Throws an Error with a
 * user-facing message on invalid values; unknown keys are ignored.
 */
export function sanitizeConfig(patch, base = freshDefaultConfig()) {
  const out = { ...base, decimals: { ...base.decimals } }
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return out

  if ('intervalHours' in patch) {
    const n = Number(patch.intervalHours)
    if (!ALLOWED_INTERVAL_HOURS.includes(n)) {
      throw new Error('拉取周期仅支持 1 / 2 / 4 / 6 / 12 / 24 小时')
    }
    out.intervalHours = n
  }
  if ('decimals' in patch) {
    if (typeof patch.decimals === 'number' || typeof patch.decimals === 'string') {
      if (typeof patch.decimals === 'string' && (patch.decimals.trim() === '' || !Number.isFinite(Number(patch.decimals)))) {
        throw new Error('小数位必须是 0–3 的数字')
      }
      out.decimals = normalizeDecimals(patch.decimals)
    } else if (patch.decimals && typeof patch.decimals === 'object') {
      const merged = { ...out.decimals }
      for (const def of METRIC_DEFS) {
        if (Object.prototype.hasOwnProperty.call(patch.decimals, def.key)) {
          merged[def.key] = patch.decimals[def.key]
        }
      }
      out.decimals = normalizeDecimals(merged)
    } else {
      throw new Error('小数位必须是 0–3 的数字或按指标对象')
    }
  }
  if ('weekStart' in patch) {
    const n = Number(patch.weekStart)
    if (!Number.isInteger(n) || n < 0 || n > 6) throw new Error('周起始日必须是 0–6（0=周日）')
    out.weekStart = n
  }
  if ('timezoneOffsetMinutes' in patch) {
    const n = Number(patch.timezoneOffsetMinutes)
    if (!Number.isInteger(n) || n < -720 || n > 840) throw new Error('时区偏移超出范围（分钟）')
    out.timezoneOffsetMinutes = n
  }
  if ('budgetEnabled' in patch) out.budgetEnabled = patch.budgetEnabled === true
  for (const key of ['dailyBudget', 'monthlyBudget']) {
    if (!(key in patch)) continue
    const n = finiteNonNegative(patch[key])
    if (Number.isNaN(n)) throw new Error('预算必须是非负数字或留空')
    out[key] = n === null || n === 0 ? null : n
  }
  if ('peakValleyCapPercent' in patch) {
    const n = Number(patch.peakValleyCapPercent)
    if (!Number.isFinite(n) || n < 0 || n > 1_000_000) throw new Error('峰谷比上限必须是 0–1000000 的百分比数值')
    out.peakValleyCapPercent = n
  }
  if ('initialBackfillDays' in patch) {
    const n = Number(patch.initialBackfillDays)
    if (!Number.isInteger(n) || n < 0 || n > 366) throw new Error('首次回补天数必须是 0–366 的整数')
    out.initialBackfillDays = n
  }
  if ('timeoutMs' in patch) {
    const n = Number(patch.timeoutMs)
    if (!Number.isInteger(n) || n < 1000 || n > 120000) throw new Error('接口超时必须是 1000–120000 毫秒')
    out.timeoutMs = n
  }
  if ('maxRetries' in patch) {
    const n = Number(patch.maxRetries)
    if (!Number.isInteger(n) || n < 0 || n > 3) throw new Error('重试次数必须是 0–3')
    out.maxRetries = n
  }
  return out
}

/** Accept raw userToken, a Bearer value, or the JSON stored in localStorage. */
export function parseTokenInput(raw) {
  if (typeof raw !== 'string') throw new Error('userToken 必须是字符串')
  let text = raw.trim()
  if (/^Bearer\s+/i.test(text)) text = text.replace(/^Bearer\s+/i, '').trim()
  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text)
      text = parsed?.value ?? parsed?.user_token ?? parsed?.token ?? ''
    } catch {
      throw new Error('userToken JSON 解析失败')
    }
  }
  if (typeof text !== 'string') throw new Error('userToken JSON 缺少 value 字段')
  text = text.trim()
  if (text.length < 8 || text.length > 8192 || /[\s\u0000-\u001f\u007f]/.test(text)) {
    throw new Error('userToken 格式无效（请粘贴平台 localStorage 中的值）')
  }
  return text
}

function cleanErrorMessage(error) {
  if (error instanceof PlatformError) return error.message
  if (error && typeof error.message === 'string') return error.message.slice(0, 400)
  return '未知错误'
}

function monthChunks(startDate, endDate) {
  const chunks = []
  let cursor = startDate
  while (cursor <= endDate) {
    const chunkEnd = endOfMonth(cursor) < endDate ? endOfMonth(cursor) : endDate
    chunks.push({ fromDate: cursor, toDate: chunkEnd })
    cursor = addDays(chunkEnd, 1)
  }
  return chunks
}

export function createUsageService(options = {}) {
  const dataDir = options.dataDir ?? defaultDataDir()
  const envToken = options.envToken ?? process.env.DEEPSEEK_PLATFORM_TOKEN ?? ''
  const baseUrl = options.baseUrl ?? process.env.DSH_USAGE_CARD_API_BASE ?? undefined
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const now = options.now ?? (() => Date.now())
  const logger = options.logger ?? console
  const scheduleTimers = options.scheduleTimers !== false
  const catchUpDelayMs = Math.max(0, Number(options.catchUpDelayMs ?? 4000))
  const fetchOptions = options.fetchOptions ?? {}
  const setNowForTests = options.now
  const store = createStore(dataDir)
  const configPath = join(dataDir, 'config.json')
  const metaPath = join(dataDir, 'meta.json')
  const credentialsPath = join(dataDir, 'credentials.json')
  const csrf = randomBytes(24).toString('hex')

  let config = freshDefaultConfig()
  let meta = defaultMeta()
  let disposed = false
  let started = false
  let timer = null
  let catchUpTimer = null
  let pullPromise = null
  let readyPromise = null

  function loadConfig() {
    const raw = readJsonFile(configPath, null)
    if (raw === null || typeof raw !== 'object') return freshDefaultConfig()
    try {
      return sanitizeConfig(raw, freshDefaultConfig())
    } catch (error) {
      logger.warn?.('[deepseek-usage-card] config.json 无效，使用默认配置：', cleanErrorMessage(error))
      return freshDefaultConfig()
    }
  }

  function loadMeta() {
    const raw = readJsonFile(metaPath, null)
    if (!raw || typeof raw !== 'object') return defaultMeta()
    return {
      ...defaultMeta(),
      lastPullTime: Number.isFinite(raw.lastPullTime) ? raw.lastPullTime : null,
      lastSuccessAt: Number.isFinite(raw.lastSuccessAt) ? raw.lastSuccessAt : null,
      lastError: raw.lastError && typeof raw.lastError === 'object' ? raw.lastError : null,
      currency: typeof raw.currency === 'string' ? raw.currency : 'CNY',
      lastPullReason: typeof raw.lastPullReason === 'string' ? raw.lastPullReason : null,
    }
  }

  function writeMeta(next) {
    meta = { ...meta, ...next }
    atomicWriteJson(metaPath, meta, 0o600)
  }

  function readCredentialFile() {
    try {
      const text = readFileSync(credentialsPath, 'utf8')
      const parsed = JSON.parse(text)
      const token = parseTokenInput(parsed?.token)
      return {
        token,
        source: 'local',
        savedAt: Number.isFinite(parsed?.savedAt) ? parsed.savedAt : null,
      }
    } catch (error) {
      if (error && error.code === 'ENOENT') return null
      logger.warn?.('[deepseek-usage-card] credentials.json 无法读取，已忽略（内容不写入日志）')
      return null
    }
  }

  function getTokenPrivate() {
    const local = readCredentialFile()
    if (local) return local
    try {
      const token = parseTokenInput(envToken)
      return { token, source: 'env', savedAt: null }
    } catch {
      return null
    }
  }

  function armNext() {
    if (disposed || !scheduleTimers) return
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    const offset = config.timezoneOffsetMinutes
    const at = nextScheduledAt(now(), config.intervalHours, offset)
    const delay = Math.max(1000, Math.min(at - now(), MAX_TIMER_DELAY_MS))
    timer = setTimeout(async () => {
      timer = null
      if (disposed) return
      const current = now()
      if (current < at - 500) {
        armNext()
        return
      }
      await runPull({ reason: 'schedule', nowMs: current })
      armNext()
    }, delay)
    timer.unref?.()
  }

  function scheduleCatchUp() {
    if (disposed || !scheduleTimers) return
    catchUpTimer = setTimeout(async () => {
      catchUpTimer = null
      if (disposed) return
      const current = now()
      // Every DSH start refreshes once, even if the watermark is already
      // current. The latest hour is provisional and may be overwritten.
      await runPull({ reason: 'startup', nowMs: current })
    }, catchUpDelayMs)
    catchUpTimer.unref?.()
  }

  async function doPull({ reason, nowMs }) {
    const offset = config.timezoneOffsetMinutes
    const current = nowMs ?? now()
    const cutoff = cutoffFor(current, offset)
    if (cutoff <= 0) return { ok: false, code: 'BAD_CUTOFF', error: '系统时间无效，无法计算拉取截止时间' }
    const credential = getTokenPrivate()
    if (!credential) {
      return { ok: false, code: 'NO_TOKEN', error: '未配置平台 userToken（请在用量看板设置中填写）' }
    }
    const force = reason === 'manual' || reason === 'startup'
    if (!force && meta.lastPullTime !== null && cutoff <= meta.lastPullTime) {
      return { ok: true, upToDate: true, cutoff }
    }

    const wallNow = current
    const wallToday = msToParts(wallNow, offset).date
    const cutoffDate = msToParts(cutoff, offset).date
    // The last hour fully covered by the cutoff starts one hour earlier. At a
    // midnight cutoff this is 23:00 of the previous date; at 17:00 it is 16:00 today.
    const lastCoveredHourDate = msToParts(cutoff - 1, offset).date
    // Only local days that ended before the cutoff are complete daily buckets.
    const dailyEndDate = addDays(cutoffDate, -1)
    const hourlyStartDate = addDays(wallToday, -1)

    try {
      const client = createPlatformClient({
        fetchImpl,
        baseUrl,
        offsetMinutes: offset,
        timeoutMs: config.timeoutMs,
        maxRetries: config.maxRetries,
        logger,
        ...fetchOptions,
      })

      const loaded = store.loadAll({ nowMs: current })
      for (const bad of loaded.corrupt) {
        logger.warn?.(`[deepseek-usage-card] 已隔离损坏的月文件 ${bad.month}${bad.quarantinedTo ? ' → ' + bad.quarantinedTo : ''}`)
      }
      let existingCoverage = { daily: [], hourly: [] }
      for (const doc of loaded.docs.values()) {
        existingCoverage = mergeCoverage(existingCoverage, doc.coverage)
      }

      // The hourly endpoint rejects ranges that are not aligned to bucket
      // boundaries, and the platform UI queries at most one local day per
      // request. Fetch yesterday and today as separate requests.
      const hourlyChunks = []
      for (let date = hourlyStartDate; date <= lastCoveredHourDate; date = addDays(date, 1)) {
        const dayStart = dateKeyToMs(date, offset)
        const endMs = Math.min(cutoff, dayStart + DAY_MS)
        if (endMs > dayStart) hourlyChunks.push({ date, startMs: dayStart, endMs })
      }
      const hourlyResults = []
      for (const chunk of hourlyChunks) {
        const result = await client.fetchBuckets({
          token: credential.token,
          startMs: chunk.startMs,
          endMs: chunk.endMs,
          bucketSeconds: 3600,
        })
        hourlyResults.push({ ...chunk, result })
      }

      // Backfill every missing calendar day inside the trailing window. This
      // makes "history backfill days" meaningful after the first sync too:
      // raising the setting fetches the newly included older days; normal
      // scheduled pulls only ask for the new day (usually yesterday).
      const dailyChunks = []
      if (config.initialBackfillDays > 0) {
        const desiredStart = addDays(dailyEndDate, -(config.initialBackfillDays - 1))
        const missingRanges = []
        for (let date = desiredStart; date <= dailyEndDate; date = addDays(date, 1)) {
          const covered = existingCoverage.daily.some((entry) => entry && entry.fromDate <= date && date <= entry.toDate)
          if (covered) continue
          const last = missingRanges[missingRanges.length - 1]
          if (last && addDays(last.toDate, 1) === date) last.toDate = date
          else missingRanges.push({ fromDate: date, toDate: date })
        }
        for (const range of missingRanges) {
          for (const chunk of monthChunks(range.fromDate, range.toDate)) {
          const result = await client.fetchBuckets({
            token: credential.token,
            startMs: dateKeyToMs(chunk.fromDate, offset),
            endMs: dateKeyToMs(addDays(chunk.toDate, 1), offset),
            bucketSeconds: 86400,
          })
          dailyChunks.push({ ...chunk, rows: result.rows, currency: result.currency })
          }
        }
      }

      const coverageAdditions = { daily: [], hourly: [] }
      const hourlyRowsByTime = new Map()
      const hourlyFullDates = new Set()
      for (const chunk of hourlyResults) {
        for (const row of chunk.result.rows) hourlyRowsByTime.set(row.timeMs, row)
        const hours = Math.floor((chunk.endMs - chunk.startMs) / HOUR_MS)
        if (hours <= 0) continue
        const toHour = Math.min(23, hours - 1)
        coverageAdditions.hourly.push({ date: chunk.date, fromHour: 0, toHour, pulledAt: current })
        if (toHour === 23) hourlyFullDates.add(chunk.date)
      }

      const hourlyCurrency = hourlyResults[0]?.result.currency || dailyChunks[0]?.currency || 'CNY'
      const records = []
      for (const entry of coverageAdditions.hourly) {
        const dayStart = dateKeyToMs(entry.date, offset)
        for (let hour = entry.fromHour; hour <= entry.toHour; hour += 1) {
          const row = hourlyRowsByTime.get(dayStart + hour * HOUR_MS)
          if (!row) continue
          const rec = {
            date: entry.date,
            hour,
            a: row.a,
            b: row.b,
            c: row.c,
            d: row.d,
            Q: row.Q,
            R: row.R,
            complete: true,
            source: 'platform-hourly',
            pulledAt: current,
            currency: hourlyCurrency,
          }
          if (!isZeroRecord(rec)) records.push(rec)
        }
      }

      for (const chunk of dailyChunks) {
        coverageAdditions.daily.push({ fromDate: chunk.fromDate, toDate: chunk.toDate, pulledAt: current })
        const byDate = new Map()
        for (const row of chunk.rows) byDate.set(row.date, row)
        for (let date = chunk.fromDate; date <= chunk.toDate; date = addDays(date, 1)) {
          if (hourlyFullDates.has(date)) continue
          const row = byDate.get(date)
          if (!row) continue
          const rec = {
            date,
            hour: null,
            a: row.a,
            b: row.b,
            c: row.c,
            d: row.d,
            Q: row.Q,
            R: row.R,
            complete: true,
            source: 'platform-daily',
            pulledAt: current,
            currency: 'CNY',
          }
          if (!isZeroRecord(rec)) records.push(rec)
        }
      }

      const result = store.upsert(records, coverageAdditions, { nowMs: current })
      writeMeta({
        lastPullTime: cutoff,
        lastSuccessAt: current,
        lastError: null,
        currency: hourlyCurrency,
        lastPullReason: reason,
      })
      logger.info?.(
        `[deepseek-usage-card] pull ok reason=${reason} cutoff=${formatDateTime(cutoff, offset)} records=${result.writtenRecords} changedMonths=${result.changedMonths.length}`,
      )
      return {
        ok: true,
        cutoff,
        lastSuccessAt: current,
        recordsWritten: result.writtenRecords,
        skippedZero: result.skippedZero,
        changedMonths: result.changedMonths,
        dailyRange: dailyChunks.length === 0 ? null : dailyChunks.map((chunk) => `${chunk.fromDate}~${chunk.toDate}`).join(', '),
        hourlyRange: `${hourlyStartDate}~${lastCoveredHourDate}`,
      }
    } catch (error) {
      const message = cleanErrorMessage(error)
      const lastError = {
        message,
        kind: error instanceof PlatformError ? error.kind : 'error',
        code: error instanceof PlatformError && error.code !== null ? error.code : null,
        at: current,
      }
      try {
        writeMeta({ lastError })
      } catch {
        // Failure metadata is best-effort; it must never hide the original error.
      }
      logger.warn?.(`[deepseek-usage-card] pull failed reason=${reason}: ${message}`)
      return { ok: false, error: message, kind: lastError.kind, code: 'PULL_FAILED' }
    }
  }

  function runPull({ reason = 'manual', nowMs = now() } = {}) {
    if (pullPromise) return pullPromise
    pullPromise = doPull({ reason, nowMs }).finally(() => {
      pullPromise = null
    })
    return pullPromise
  }

  async function init() {
    if (!readyPromise) {
      readyPromise = (async () => {
        mkdirSync(dataDir, { recursive: true })
        config = loadConfig()
        meta = loadMeta()
      })()
    }
    await readyPromise
    return service
  }

  async function start() {
    await init()
    if (started || disposed) return
    started = true
    armNext()
    scheduleCatchUp()
  }

  function dispose() {
    disposed = true
    if (timer !== null) clearTimeout(timer)
    if (catchUpTimer !== null) clearTimeout(catchUpTimer)
    timer = null
    catchUpTimer = null
  }

  function statusView(currentMs, effectiveWatermarkMs = meta.lastPullTime) {
    const token = getTokenPrivate()
    const offset = config.timezoneOffsetMinutes
    const nextAt = nextScheduledAt(currentMs, config.intervalHours, offset)
    const lastError = meta.lastError
    return {
      auth: {
        hasToken: token !== null,
        source: token?.source ?? null,
        savedAt: token?.savedAt ?? null,
      },
      status: {
        phase: pullPromise ? 'pulling' : 'idle',
        lastSuccessAt: meta.lastSuccessAt,
        lastPullTime: meta.lastPullTime,
        lastError,
        nextPullAt: nextAt,
        currency: meta.currency || 'CNY',
        offline: !!(lastError && meta.lastSuccessAt),
        lastSuccessText: meta.lastSuccessAt === null || meta.lastSuccessAt === undefined ? '—' : formatDateTime(meta.lastSuccessAt, offset),
        lastPullText: effectiveWatermarkMs === null || effectiveWatermarkMs === undefined
          ? '—'
          : meta.lastPullTime !== null && Number.isFinite(meta.lastPullTime)
            ? formatDateTime(effectiveWatermarkMs - HOUR_MS, offset) + '（含当前小时）'
            : formatDateTime(effectiveWatermarkMs, offset),
        nextPullText: formatDateTime(nextAt, offset),
        generatedText: formatDateTime(currentMs, offset),
      },
    }
  }

  async function getState(view = 'week') {
    await init()
    const currentMs = now()
    const offset = config.timezoneOffsetMinutes
    const loaded = store.loadAll({ nowMs: currentMs })
    const records = []
    let coverage = { daily: [], hourly: [] }
    for (const doc of loaded.docs.values()) {
      records.push(...doc.records)
      coverage = mergeCoverage(coverage, doc.coverage)
    }
    const derivedWatermark = latestCoverageWatermark(coverage, offset)
    let effectiveWatermark = Number.isFinite(meta.lastPullTime) ? meta.lastPullTime : null
    if (derivedWatermark !== null) {
      effectiveWatermark = effectiveWatermark === null ? derivedWatermark : Math.max(effectiveWatermark, derivedWatermark)
    }
    const watermarkMs = effectiveWatermark === null ? undefined : effectiveWatermark
    const dash = buildDashboardView({
      records,
      coverage,
      view,
      nowMs: currentMs,
      watermarkMs,
      config,
      offsetMinutes: offset,
    })
    const st = statusView(currentMs, effectiveWatermark)
    return {
      ok: true,
      csrf,
      generatedAt: currentMs,
      view: dash.view,
      config: { ...config, decimals: { ...config.decimals } },
      auth: st.auth,
      status: st.status,
      dataDir: store.dir,
      months: store.listMonths(),
      today: dash.today,
      week: dash.week,
      selected: dash.selected,
      previous: dash.previous,
      report: dash.report,
      chart: dash.chart,
      alerts: dash.alerts,
      lastDays: dash.lastDays,
      anchorDate: dash.anchorDate,
      corruptMonths: loaded.corrupt.map((item) => ({ month: item.month, error: item.error })),
    }
  }

  async function refresh(view = 'week') {
    await init()
    await runPull({ reason: 'manual' })
    return getState(view)
  }

  async function setToken(raw) {
    await init()
    const token = parseTokenInput(raw)
    atomicWriteJson(credentialsPath, { version: 1, token, savedAt: now() }, 0o600)
    return { ok: true }
  }

  async function clearToken() {
    await init()
    try {
      if (existsSync(credentialsPath)) rmSync(credentialsPath, { force: true })
    } catch (error) {
      throw new Error('清除本地凭据失败：' + cleanErrorMessage(error))
    }
    return { ok: true }
  }

  async function setConfig(patch) {
    await init()
    const next = sanitizeConfig(patch, config)
    atomicWriteJson(configPath, next, 0o600)
    config = next
    armNext()
    return { ok: true }
  }

  async function deleteRange(fromDate, toDate) {
    await init()
    return store.deleteRange(fromDate, toDate, { nowMs: now() })
  }

  async function exportBackup(format, month = null) {
    await init()
    return store.exportBackup(format, { month, nowMs: now() })
  }

  async function importBackup({ format, content, mode = 'merge' }) {
    await init()
    return store.importBackup(format, content, { mode, nowMs: now() })
  }

  const service = {
    dataDir: store.dir,
    csrf,
    init,
    start,
    dispose,
    runPull,
    refresh,
    getState,
    setToken,
    clearToken,
    setConfig,
    deleteRange,
    exportBackup,
    importBackup,
    // Test helpers (not exposed over HTTP).
    _test: {
      store,
      getConfig: () => ({ ...config, decimals: { ...config.decimals } }),
      getMeta: () => ({ ...meta }),
      cutoffFor: (ms) => cutoffFor(ms, config.timezoneOffsetMinutes),
      setNow: setNowForTests,
    },
  }
  return service
}

export { aggregateRange }
