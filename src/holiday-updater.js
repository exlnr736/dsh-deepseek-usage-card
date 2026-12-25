// Lazy, startup-only annual holiday check. No timers and no polling: one
// public JSON request at most once per holiday-check year, only if due.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PEAK_CALENDAR_VERSION, PEAK_RANGES, holidayDays, setPeakHolidayRanges } from './peak.js'

export const HOLIDAY_SOURCE_URL = 'https://cdn.jsdelivr.net/gh/exlnr736/dsh-deepseek-usage-card@main/data/holidays.json'
export const HOLIDAY_CACHE_FILE = 'holidays-cache.json'
export const FIRST_HOLIDAY_CHECK_AT = holidayCheckInstantForYear(2027)
const MAX_BODY_BYTES = 256 * 1024
const MAX_RANGE_DAYS = 366
const MAX_TOTAL_DAYS = 1500
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const VERSION_RE = /^\d{4}(?:\.\d+){1,2}$/

export function holidayCachePath(dataDir) {
  return join(dataDir, HOLIDAY_CACHE_FILE)
}

/** Instant of 31 December 12:00 Beijing time for a Beijing calendar year. */
export function holidayCheckInstantForYear(year) {
  return Date.UTC(year, 11, 31, 4, 0, 0)
}

function beijingYear(ms) {
  return new Date(ms + 480 * 60_000).getUTCFullYear()
}

/** The most recent annual check instant due at or before fromMs, or null before the first check. */
export function lastHolidayCheckDueAt(fromMs) {
  if (!Number.isFinite(fromMs) || fromMs < FIRST_HOLIDAY_CHECK_AT) return null
  const year = beijingYear(fromMs)
  const candidate = holidayCheckInstantForYear(year)
  const last = candidate <= fromMs ? candidate : holidayCheckInstantForYear(year - 1)
  return last < FIRST_HOLIDAY_CHECK_AT ? null : last
}

export function compareHolidayVersions(a, b) {
  const left = String(a).split('.').map(Number)
  const right = String(b).split('.').map(Number)
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const x = Number.isFinite(left[i]) ? left[i] : 0
    const y = Number.isFinite(right[i]) ? right[i] : 0
    if (x !== y) return x > y ? 1 : -1
  }
  return 0
}

function isRealDate(text) {
  if (typeof text !== 'string' || !DATE_RE.test(text)) return false
  const parsed = Date.parse(text + 'T00:00:00Z')
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === text
}

function inclusiveDays(from, to) {
  return Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000) + 1
}

function coversExistingHolidays(existingRanges, nextRanges) {
  const next = holidayDays(nextRanges)
  for (const date of holidayDays(existingRanges)) {
    if (!next.has(date)) return false
  }
  return true
}

/** Validate an external/cached holiday document and return a detached copy. */
export function parseHolidayDocument(value, origin = 'unknown') {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('节假日数据必须是 JSON 对象')
  }
  const version = typeof value.version === 'string' ? value.version.trim() : ''
  if (!VERSION_RE.test(version)) throw new Error('节假日数据版本格式无效')
  let updated
  if (value.updated !== undefined) {
    if (!isRealDate(value.updated)) throw new Error('节假日数据 updated 无效')
    updated = value.updated
  }
  if (!Array.isArray(value.ranges) || value.ranges.length === 0 || value.ranges.length > 200) {
    throw new Error('节假日数据 ranges 无效')
  }
  const ranges = []
  let total = 0
  for (const item of value.ranges) {
    if (!Array.isArray(item) || item.length !== 2) throw new Error('节假日区间格式无效')
    const [from, to] = item
    if (!isRealDate(from) || !isRealDate(to) || from > to) throw new Error('节假日区间日期无效')
    const days = inclusiveDays(from, to)
    if (days > MAX_RANGE_DAYS) throw new Error('节假日区间过长')
    total += days
    if (total > MAX_TOTAL_DAYS) throw new Error('节假日总天数过多')
    ranges.push([from, to])
  }
  return { version, updated, ranges, origin }
}

/**
 * Create the lazy annual updater. Call start() on plugin activation; it loads
 * an existing cache immediately and performs one HTTP check only when due.
 * There is no timer and no retry loop.
 */
export function createHolidayUpdater(options = {}) {
  const dataDir = options.dataDir
  if (typeof dataDir !== 'string' || dataDir === '') throw new Error('holiday updater requires dataDir')
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const now = options.now ?? (() => Date.now())
  const logger = options.logger ?? console
  const sourceUrl = options.sourceUrl ?? HOLIDAY_SOURCE_URL
  const timeoutMs = Math.max(10, Number(options.timeoutMs) || 15000)
  const applyRanges = options.applyRanges ?? setPeakHolidayRanges
  const cachePath = holidayCachePath(dataDir)
  let active = {
    version: PEAK_CALENDAR_VERSION,
    updated: undefined,
    ranges: PEAK_RANGES.map(([from, to]) => [from, to]),
    lastCheckAt: 0,
  }
  let started = false
  let disposed = false
  let inFlight = null
  let activeController = null

  function writeCache(doc, lastCheckAt) {
    mkdirSync(dataDir, { recursive: true })
    const tmp = cachePath + '.tmp-' + process.pid
    writeFileSync(tmp, JSON.stringify({
      version: doc.version,
      updated: doc.updated,
      ranges: doc.ranges,
      lastCheckAt,
    }, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
    renameSync(tmp, cachePath)
  }

  function loadState() {
    let raw = null
    try {
      raw = JSON.parse(readFileSync(cachePath, 'utf8'))
    } catch (error) {
      if (error && error.code !== 'ENOENT') logger.warn?.('[deepseek-usage-card] 节假日缓存无法读取，已使用内置表')
    }
    if (raw) {
      try {
        const cached = parseHolidayDocument(raw, 'cache')
        const storedCheckAt = Number.isFinite(raw.lastCheckAt) && raw.lastCheckAt >= 0 ? raw.lastCheckAt : 0
        // A clock rollback or hand-edited cache must not suppress the next
        // annual check indefinitely. Ignore timestamps far in the future.
        const lastCheckAt = storedCheckAt > now() + 24 * 60 * 60 * 1000 ? 0 : storedCheckAt
        if (compareHolidayVersions(cached.version, PEAK_CALENDAR_VERSION) > 0 && coversExistingHolidays(PEAK_RANGES, cached.ranges)) {
          active = { ...cached, lastCheckAt }
          applyRanges(cached.ranges)
          return
        }
        if (compareHolidayVersions(cached.version, PEAK_CALENDAR_VERSION) <= 0) {
          active = {
            version: PEAK_CALENDAR_VERSION,
            updated: undefined,
            ranges: PEAK_RANGES.map(([from, to]) => [from, to]),
            lastCheckAt,
          }
          applyRanges(PEAK_RANGES)
          return
        }
        logger.warn?.('[deepseek-usage-card] 节假日缓存缺少已有日期，已使用内置表')
      } catch (error) {
        logger.warn?.('[deepseek-usage-card] 节假日缓存无效，已使用内置表')
      }
    }
    active = {
      version: PEAK_CALENDAR_VERSION,
      updated: undefined,
      ranges: PEAK_RANGES.map(([from, to]) => [from, to]),
      lastCheckAt: 0,
    }
    applyRanges(PEAK_RANGES)
  }

  async function checkForUpdate() {
    if (disposed) return { ok: false, updated: false, version: active.version, error: '插件已停用' }
    if (inFlight) return inFlight
    inFlight = (async () => {
      if (typeof fetchImpl !== 'function') {
        return { ok: false, updated: false, version: active.version, error: 'fetch 不可用' }
      }
      const controller = new AbortController()
      activeController = controller
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      try {
        let response
        try {
          response = await fetchImpl(sourceUrl, {
            method: 'GET',
            headers: { Accept: 'application/json' },
            signal: controller.signal,
          })
        } catch (error) {
          const message = controller.signal.aborted ? '请求超时' : (error && error.message ? error.message : '网络请求失败')
          logger.warn?.(`[deepseek-usage-card] 节假日更新检查失败：${message}`)
          return { ok: false, updated: false, version: active.version, error: message }
        }
        const status = Number(response?.status ?? 0)
        if (status < 200 || status >= 300) {
          return { ok: false, updated: false, version: active.version, error: `HTTP ${status}` }
        }
        const declared = Number(response.headers?.get?.('content-length'))
        if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
          return { ok: false, updated: false, version: active.version, error: '响应过大' }
        }
        let text
        try {
          text = await response.text()
        } catch (error) {
          return { ok: false, updated: false, version: active.version, error: '读取响应失败' }
        }
        if (Buffer.byteLength(text, 'utf8') > MAX_BODY_BYTES) {
          return { ok: false, updated: false, version: active.version, error: '响应过大' }
        }
        let parsed
        try {
          parsed = JSON.parse(text)
        } catch (error) {
          return { ok: false, updated: false, version: active.version, error: '节假日源没有返回 JSON' }
        }
        let remote
        try {
          remote = parseHolidayDocument(parsed, 'remote')
        } catch (error) {
          return { ok: false, updated: false, version: active.version, error: error.message || '节假日数据无效' }
        }
        if (disposed) return { ok: false, updated: false, version: active.version, error: '插件已停用' }
        const currentMs = now()
        if (compareHolidayVersions(remote.version, active.version) > 0) {
          // Holiday tables are cumulative. Refuse a newer document that drops
          // dates already in force, so historical peak/off-peak totals cannot
          // silently change because an older year was omitted.
          if (!coversExistingHolidays(active.ranges, remote.ranges)) {
            return { ok: false, updated: false, version: active.version, error: '新节假日表缺少已有日期' }
          }
          try {
            writeCache(remote, currentMs)
          } catch (error) {
            return { ok: false, updated: false, version: active.version, error: '无法保存节假日缓存' }
          }
          active = { ...remote, lastCheckAt: currentMs }
          applyRanges(remote.ranges)
          logger.info?.(`[deepseek-usage-card] 节假日表已更新到 ${remote.version}`)
          return { ok: true, updated: true, version: remote.version }
        }
        try {
          writeCache(active, currentMs)
        } catch (error) {
          return { ok: false, updated: false, version: active.version, error: '无法保存节假日检查记录' }
        }
        active = { ...active, lastCheckAt: currentMs }
        return { ok: true, updated: false, version: active.version }
      } finally {
        clearTimeout(timer)
        if (activeController === controller) activeController = null
      }
    })()
    try {
      return await inFlight
    } finally {
      inFlight = null
    }
  }

  async function start() {
    if (disposed || started) return null
    started = true
    loadState()
    const due = lastHolidayCheckDueAt(now())
    if (due === null || active.lastCheckAt >= due) return null
    return checkForUpdate()
  }

  function dispose() {
    disposed = true
    if (activeController) {
      try { activeController.abort() } catch { /* ignore */ }
      activeController = null
    }
  }

  return {
    start,
    dispose,
    checkForUpdate,
    getActive: () => ({ version: active.version, updated: active.updated, ranges: active.ranges.map(([a, b]) => [a, b]), lastCheckAt: active.lastCheckAt }),
  }
}
