// Monthly JSON storage with zero-write protection, atomic writes, deletion,
// corruption quarantine, and JSON/CSV backup + restore. No credentials live here.

import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import {
  addDays,
  daysInclusive,
  endOfMonth,
  isValidDateKey,
  isValidMonthKey,
  monthKey,
  monthsBetween,
  startOfMonth,
} from './time.js'
import {
  deleteCoverageRange,
  isZeroRecord,
  latestDailyCovered,
  mergeCoverage,
  recordKey,
} from './aggregator.js'

const NUMERIC_FIELDS = ['a', 'b', 'c', 'd', 'Q', 'R', 'Rhigh', 'Rlow']
const RECORD_FIELDS = [
  'date',
  'hour',
  'a',
  'b',
  'c',
  'd',
  'Q',
  'R',
  'Rhigh',
  'Rlow',
  'complete',
  'source',
  'pulledAt',
  'currency',
]
const CSV_HEADER = [
  'type',
  'month',
  'date',
  'hour',
  'fromDate',
  'toDate',
  'fromHour',
  'toHour',
  'a',
  'b',
  'c',
  'd',
  'Q',
  'R',
  'Rhigh',
  'Rlow',
  'complete',
  'source',
  'pulledAt',
  'currency',
]

function finiteNonNegative(value) {
  if (value === null || value === undefined || value === '') return null
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) && n >= 0 ? n : Number.NaN
}

/** Validate and normalize one record. Throws on malformed input. */
export function normalizeRecord(raw, { nowMs = Date.now() } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('record must be an object')
  if (!isValidDateKey(raw.date)) throw new Error(`invalid record date: ${String(raw.date)}`)
  let hour = null
  if (raw.hour !== null && raw.hour !== undefined && raw.hour !== '') {
    hour = Number(raw.hour)
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) throw new Error(`invalid hour for ${raw.date}`)
  }
  const out = {
    date: raw.date,
    hour,
    a: 0,
    b: 0,
    c: 0,
    d: null,
    Q: null,
    R: null,
    complete: raw.complete !== false,
    source: typeof raw.source === 'string' ? raw.source : 'import',
    pulledAt: Number.isFinite(Number(raw.pulledAt)) ? Number(raw.pulledAt) : nowMs,
    currency: typeof raw.currency === 'string' && raw.currency !== '' ? raw.currency : 'CNY',
  }
  for (const field of NUMERIC_FIELDS) {
    if (!(field in raw)) continue
    const n = finiteNonNegative(raw[field])
    if (Number.isNaN(n)) throw new Error(`invalid numeric field ${field} on ${raw.date}`)
    out[field] = n
  }
  if (out.a === null) out.a = 0
  if (out.b === null) out.b = 0
  if (out.c === null) out.c = 0
  if (out.d === null) out.d = out.a + out.b + out.c
  if (raw.currency !== undefined && out.currency !== 'CNY') {
    throw new Error(`unsupported currency ${out.currency}; amounts must be in CNY (yuan)`)
  }
  return out
}

function coverageEntryDaily(raw) {
  if (!raw || !isValidDateKey(raw.fromDate) || !isValidDateKey(raw.toDate) || raw.fromDate > raw.toDate) {
    throw new Error('invalid daily coverage interval')
  }
  return {
    fromDate: raw.fromDate,
    toDate: raw.toDate,
    pulledAt: Number.isFinite(Number(raw.pulledAt)) ? Number(raw.pulledAt) : 0,
  }
}

function coverageEntryHourly(raw) {
  if (!raw || !isValidDateKey(raw.date)) throw new Error('invalid hourly coverage date')
  const fromHour = Number(raw.fromHour)
  const toHour = Number(raw.toHour)
  if (
    !Number.isInteger(fromHour) ||
    !Number.isInteger(toHour) ||
    fromHour < 0 ||
    toHour > 23 ||
    fromHour > toHour
  ) {
    throw new Error(`invalid hourly coverage range on ${raw.date}`)
  }
  return {
    date: raw.date,
    fromHour,
    toHour,
    pulledAt: Number.isFinite(Number(raw.pulledAt)) ? Number(raw.pulledAt) : 0,
  }
}

function normalizeCoverageInput(raw) {
  const daily = Array.isArray(raw?.daily) ? raw.daily.map(coverageEntryDaily) : []
  const hourly = Array.isArray(raw?.hourly) ? raw.hourly.map(coverageEntryHourly) : []
  return { daily, hourly }
}

export function normalizeMonthDoc(month, raw, { nowMs = Date.now() } = {}) {
  if (!isValidMonthKey(month)) throw new Error(`invalid month key: ${month}`)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`month ${month} is not an object`)
  if (raw.month !== undefined && raw.month !== month) throw new Error(`month mismatch: ${month} vs ${raw.month}`)
  const records = Array.isArray(raw.records) ? raw.records.map((r) => normalizeRecord(r, { nowMs })) : []
  for (const rec of records) {
    if (monthKey(rec.date) !== month) throw new Error(`record ${rec.date} does not belong to ${month}`)
  }
  const coverage = normalizeCoverageInput(raw.coverage)
  for (const entry of coverage.daily) {
    if (monthKey(entry.fromDate) !== month || monthKey(entry.toDate) !== month) {
      throw new Error(`daily coverage crosses month ${month}; split it per month`)
    }
  }
  for (const entry of coverage.hourly) {
    if (monthKey(entry.date) !== month) throw new Error(`hourly coverage ${entry.date} does not belong to ${month}`)
  }
  const map = new Map()
  for (const rec of records) map.set(recordKey(rec), rec)
  const sortedRecords = [...map.values()].sort((x, y) => recordKey(x).localeCompare(recordKey(y)))
  const merged = mergeCoverage(coverage, { daily: [], hourly: [] })
  return {
    version: 1,
    month,
    updatedAt: Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : nowMs,
    records: sortedRecords,
    coverage: merged,
  }
}

function payloadOf(doc) {
  // Zero-write fingerprint: pull timestamps are metadata, not data changes.
  const records = doc.records.map(({ pulledAt: _pulledAt, ...rest }) => rest)
  const daily = doc.coverage.daily.map(({ pulledAt: _pulledAt, ...rest }) => rest)
  const hourly = doc.coverage.hourly.map(({ pulledAt: _pulledAt, ...rest }) => rest)
  return JSON.stringify({ version: 1, month: doc.month, records, coverage: { daily, hourly } })
}

function atomicWrite(path, text, mode = 0o600) {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.${Date.now()}.${randomBytes(4).toString('hex')}.tmp`
  try {
    writeFileSync(tmp, text, { encoding: 'utf8', mode })
    renameSync(tmp, path)
    try {
      chmodSync(path, mode)
    } catch {
      // chmod is best-effort on Windows.
    }
  } catch (error) {
    try {
      rmSync(tmp, { force: true })
    } catch {
      // ignore cleanup failure
    }
    throw error
  }
}

export function atomicWriteJson(path, value, mode = 0o600) {
  atomicWrite(path, JSON.stringify(value, null, 2) + '\n', mode)
}

export function readJsonFile(path, fallback = null) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    if (error && error.code === 'ENOENT') return fallback
    return fallback
  }
}

export function csvEscape(value) {
  if (value === null || value === undefined) return ''
  const text = String(value)
  if (/[",\r\n]/.test(text)) return `"${text.replaceAll('"', '""')}"`
  return text
}

export function parseCsv(text) {
  const input = String(text).replace(/^\uFEFF/, '')
  const rows = []
  let row = []
  let field = ''
  let inQuotes = false
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"'
          i += 1
        } else {
          inQuotes = false
        }
      } else {
        field += ch
      }
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      row.push(field)
      field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') i += 1
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else {
      field += ch
    }
  }
  if (inQuotes) throw new Error('CSV has an unterminated quoted field')
  if (field !== '' || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  return rows.filter((r) => r.length > 1 || (r.length === 1 && r[0].trim() !== ''))
}

export function parseCsvBackup(text, { nowMs = Date.now() } = {}) {
  const rows = parseCsv(text)
  if (rows.length === 0) throw new Error('CSV is empty')
  const header = rows[0].map((h) => h.trim())
  for (const required of ['type', 'month', 'pulledAt']) {
    if (!header.includes(required)) throw new Error(`CSV missing column: ${required}`)
  }
  const months = new Map()
  const getMonth = (month) => {
    if (!isValidMonthKey(month)) throw new Error(`CSV invalid month: ${month}`)
    if (!months.has(month)) months.set(month, { month, records: [], coverage: { daily: [], hourly: [] } })
    return months.get(month)
  }
  for (let i = 1; i < rows.length; i += 1) {
    const cells = rows[i]
    if (cells.length === 1 && cells[0] === '') continue
    if (cells.length !== header.length) throw new Error(`CSV row ${i + 1}: expected ${header.length} columns, got ${cells.length}`)
    const row = Object.fromEntries(header.map((h, index) => [h, cells[index]]))
    const type = row.type
    if (type === 'record') {
      const month = row.month || (row.date ? row.date.slice(0, 7) : '')
      getMonth(month).records.push({
        date: row.date,
        hour: row.hour === '' ? null : Number(row.hour),
        a: row.a === '' ? null : Number(row.a),
        b: row.b === '' ? null : Number(row.b),
        c: row.c === '' ? null : Number(row.c),
        d: row.d === '' ? null : Number(row.d),
        Q: row.Q === '' ? null : Number(row.Q),
        R: row.R === '' ? null : Number(row.R),
        Rhigh: row.Rhigh === '' ? null : Number(row.Rhigh),
        Rlow: row.Rlow === '' ? null : Number(row.Rlow),
        complete: row.complete === '' ? true : row.complete === 'true' || row.complete === '1',
        source: row.source || 'csv-import',
        pulledAt: Number(row.pulledAt),
        currency: row.currency || 'CNY',
      })
    } else if (type === 'coverage_daily') {
      const month = row.month || (row.fromDate ? row.fromDate.slice(0, 7) : '')
      getMonth(month).coverage.daily.push({
        fromDate: row.fromDate,
        toDate: row.toDate,
        pulledAt: Number(row.pulledAt),
      })
    } else if (type === 'coverage_hourly') {
      const month = row.month || (row.date ? row.date.slice(0, 7) : '')
      getMonth(month).coverage.hourly.push({
        date: row.date,
        fromHour: Number(row.fromHour),
        toHour: Number(row.toHour),
        pulledAt: Number(row.pulledAt),
      })
    } else {
      throw new Error(`CSV row ${i + 1}: unknown type ${type}`)
    }
  }
  return months
}

export function parseJsonBackup(text, { nowMs = Date.now() } = {}) {
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('备份不是有效的 JSON')
  }
  if (!parsed || typeof parsed !== 'object' || parsed.format !== 'deepseek-usage-card-backup') {
    throw new Error('不是 deepseek-usage-card 的备份文件')
  }
  if (parsed.version !== 1) throw new Error(`不支持的备份版本: ${String(parsed.version)}`)
  if (!parsed.months || typeof parsed.months !== 'object' || Array.isArray(parsed.months)) {
    throw new Error('备份缺少 months 对象')
  }
  const months = new Map()
  for (const [month, raw] of Object.entries(parsed.months)) {
    if (!isValidMonthKey(month)) throw new Error(`备份包含非法月份: ${month}`)
    const normalized = normalizeMonthDoc(month, raw, { nowMs })
    months.set(month, normalized)
  }
  return months
}

function backupsToJson(months, nowMs) {
  const out = {}
  for (const month of [...months.keys()].sort()) {
    const doc = months.get(month)
    out[month] = {
      version: 1,
      month: doc.month,
      updatedAt: doc.updatedAt,
      records: doc.records,
      coverage: doc.coverage,
    }
  }
  return JSON.stringify(
    {
      format: 'deepseek-usage-card-backup',
      version: 1,
      exportedAt: new Date(nowMs).toISOString(),
      months: out,
    },
    null,
    2,
  ) + '\n'
}

function backupsToCsv(months) {
  const lines = [CSV_HEADER.join(',')]
  for (const month of [...months.keys()].sort()) {
    const doc = months.get(month)
    for (const rec of doc.records) {
      lines.push(
        [
          'record',
          month,
          rec.date,
          rec.hour === null ? '' : rec.hour,
          '',
          '',
          '',
          '',
          rec.a,
          rec.b,
          rec.c,
          rec.d,
          rec.Q,
          rec.R,
          rec.Rhigh,
          rec.Rlow,
          rec.complete === false ? 'false' : 'true',
          rec.source,
          rec.pulledAt,
          rec.currency,
        ]
          .map(csvEscape)
          .join(','),
      )
    }
    for (const entry of doc.coverage.daily) {
      lines.push(
        [
          'coverage_daily',
          month,
          '',
          '',
          entry.fromDate,
          entry.toDate,
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          entry.pulledAt ?? 0,
          '',
        ]
          .map(csvEscape)
          .join(','),
      )
    }
    for (const entry of doc.coverage.hourly) {
      lines.push(
        [
          'coverage_hourly',
          month,
          entry.date,
          '',
          '',
          '',
          entry.fromHour,
          entry.toHour,
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          entry.pulledAt ?? 0,
          '',
        ]
          .map(csvEscape)
          .join(','),
      )
    }
  }
  return '\uFEFF' + lines.join('\n') + '\n'
}

export function createStore(dir) {
  const root = resolve(dir)
  mkdirSync(root, { recursive: true })

  const monthPath = (month) => {
    if (!isValidMonthKey(month)) throw new Error(`invalid month key: ${month}`)
    return join(root, `${month}.json`)
  }

  const emptyDoc = (month) => ({
    version: 1,
    month,
    updatedAt: 0,
    records: [],
    coverage: { daily: [], hourly: [] },
  })

  function listMonths() {
    let names = []
    try {
      names = readdirSync(root)
    } catch {
      return []
    }
    return names
      .map((name) => /^(\d{4}-\d{2})\.json$/.exec(name)?.[1])
      .filter((month) => month && isValidMonthKey(month))
      .sort()
  }

  function readMonth(month, { quarantine = true, nowMs = Date.now() } = {}) {
    const path = monthPath(month)
    if (!existsSync(path)) return { ...emptyDoc(month), exists: false, corrupt: false }
    let text
    try {
      text = readFileSync(path, 'utf8')
      const parsed = JSON.parse(text)
      const doc = normalizeMonthDoc(month, parsed, { nowMs })
      return { ...doc, exists: true, corrupt: false }
    } catch (error) {
      let quarantinedTo = null
      if (quarantine) {
        try {
          quarantinedTo = `${path}.corrupt-${Date.now()}`
          renameSync(path, quarantinedTo)
        } catch {
          quarantinedTo = null
        }
      }
      return {
        ...emptyDoc(month),
        exists: true,
        corrupt: true,
        error: error && error.message ? error.message : String(error),
        quarantinedTo,
      }
    }
  }

  function writeMonth(month, rawDoc, { nowMs = Date.now() } = {}) {
    const path = monthPath(month)
    const doc = normalizeMonthDoc(month, rawDoc, { nowMs })
    if (existsSync(path)) {
      try {
        const existing = normalizeMonthDoc(month, JSON.parse(readFileSync(path, 'utf8')), { nowMs })
        if (payloadOf(existing) === payloadOf(doc)) return false
      } catch {
        // Let the caller's overwrite repair a corrupt file (readMonth already quarantines on reads).
      }
    }
    const serialized = JSON.stringify({ ...doc, updatedAt: nowMs }) + '\n'
    atomicWrite(path, serialized)
    return true
  }

  function loadAll({ nowMs = Date.now() } = {}) {
    const docs = new Map()
    const corrupt = []
    for (const month of listMonths()) {
      const doc = readMonth(month, { quarantine: true, nowMs })
      if (doc.corrupt) corrupt.push({ month, error: doc.error, quarantinedTo: doc.quarantinedTo })
      docs.set(month, doc)
    }
    return { docs, corrupt }
  }

  function upsert(records, coverageAdditions = { daily: [], hourly: [] }, { nowMs = Date.now() } = {}) {
    const normalized = []
    let skippedZero = 0
    for (const raw of Array.isArray(records) ? records : []) {
      const rec = normalizeRecord(raw, { nowMs })
      if (isZeroRecord(rec)) {
        skippedZero += 1
        continue
      }
      normalized.push(rec)
    }
    const coverage = normalizeCoverageInput(coverageAdditions)
    const months = new Set()
    for (const rec of normalized) months.add(monthKey(rec.date))
    for (const entry of coverage.daily) {
      for (const m of monthsBetween(entry.fromDate, entry.toDate)) months.add(m)
    }
    for (const entry of coverage.hourly) months.add(monthKey(entry.date))
    const changedMonths = []
    let writtenRecords = 0
    for (const month of [...months].sort()) {
      const doc = readMonth(month, { quarantine: true, nowMs })
      const map = new Map(doc.records.map((r) => [recordKey(r), r]))
      const monthRecords = normalized.filter((r) => monthKey(r.date) === month)
      for (const rec of monthRecords) {
        const key = recordKey(rec)
        if (map.has(key)) {
          const previous = map.get(key)
          const { pulledAt: _oldPulledAt, ...oldRest } = previous
          const { pulledAt: _newPulledAt, ...newRest } = rec
          // Zero-write: a later pull timestamp alone is not a data change.
          if (JSON.stringify(oldRest) === JSON.stringify(newRest)) continue
        }
        map.set(key, rec)
        writtenRecords += 1
      }
      const monthCoverage = {
        daily: coverage.daily.filter((e) => monthKey(e.fromDate) === month),
        hourly: coverage.hourly.filter((e) => monthKey(e.date) === month),
      }
      const next = {
        ...doc,
        month,
        updatedAt: nowMs,
        records: [...map.values()],
        coverage: mergeCoverage(doc.coverage, monthCoverage),
      }
      const changed = writeMonth(month, next, { nowMs })
      if (changed) changedMonths.push(month)
      else if (monthRecords.length === 0) {
        // Coverage-only no-op also counts as unchanged.
      }
    }
    return { changedMonths, changed: changedMonths.length > 0, writtenRecords, skippedZero }
  }

  function deleteRange(fromDate, toDate, { nowMs = Date.now() } = {}) {
    if (!isValidDateKey(fromDate) || !isValidDateKey(toDate) || fromDate > toDate) {
      throw new Error('invalid delete date range')
    }
    let deletedRecords = 0
    let removedFiles = 0
    const changedMonths = []
    for (const month of monthsBetween(fromDate, toDate)) {
      const path = monthPath(month)
      if (!existsSync(path)) continue
      const doc = readMonth(month, { quarantine: true, nowMs })
      if (doc.corrupt) continue
      const kept = doc.records.filter((rec) => rec.date < fromDate || rec.date > toDate)
      deletedRecords += doc.records.length - kept.length
      const coverage = deleteCoverageRange(doc.coverage, fromDate, toDate)
      const empty = kept.length === 0 && coverage.daily.length === 0 && coverage.hourly.length === 0
      if (empty) {
        rmSync(path, { force: true })
        removedFiles += 1
        changedMonths.push(month)
        continue
      }
      const changed = writeMonth(month, { ...doc, records: kept, coverage, updatedAt: nowMs }, { nowMs })
      if (changed) changedMonths.push(month)
    }
    return { fromDate, toDate, deletedRecords, removedFiles, changedMonths }
  }

  function exportBackup(format, { month = null, nowMs = Date.now() } = {}) {
    if (format !== 'json' && format !== 'csv') throw new Error('format must be json or csv')
    const months = new Map()
    if (month !== null && month !== undefined && month !== '') {
      if (!isValidMonthKey(month)) throw new Error('month must be YYYY-MM')
      const doc = readMonth(month, { quarantine: true, nowMs })
      if (doc.exists && !doc.corrupt) months.set(month, doc)
    } else {
      for (const m of listMonths()) {
        const doc = readMonth(m, { quarantine: true, nowMs })
        if (doc.exists && !doc.corrupt) months.set(m, doc)
      }
    }
    const stamp = new Date(nowMs).toISOString().slice(0, 10)
    const suffix = month ? `-${month}` : '-all'
    return format === 'json'
      ? { format, mime: 'application/json', filename: `deepseek-usage${suffix}-${stamp}.json`, content: backupsToJson(months, nowMs) }
      : { format, mime: 'text/csv', filename: `deepseek-usage${suffix}-${stamp}.csv`, content: backupsToCsv(months) }
  }

  function parseBackup(format, content, { nowMs = Date.now() } = {}) {
    if (format === 'json') return parseJsonBackup(content, { nowMs })
    if (format === 'csv') return parseCsvBackup(content, { nowMs })
    throw new Error('format must be json or csv')
  }

  function importBackup(format, content, { mode = 'merge', nowMs = Date.now() } = {}) {
    if (mode !== 'merge' && mode !== 'overwrite') throw new Error('mode must be merge or overwrite')
    const imported = parseBackup(format, content, { nowMs })
    if (imported.size === 0) throw new Error('备份里没有可导入的月份')
    const stats = { months: 0, recordsAdded: 0, recordsUpdated: 0, changedMonths: [] }
    for (const month of [...imported.keys()].sort()) {
      const incoming = imported.get(month)
      const existing = readMonth(month, { quarantine: true, nowMs })
      const base = existing.corrupt || !existing.exists ? emptyDoc(month) : existing
      const map = new Map(base.records.map((r) => [recordKey(r), r]))
      for (const rec of incoming.records) {
        if (isZeroRecord(rec)) continue
        const key = recordKey(rec)
        if (map.has(key)) {
          if (mode === 'merge') continue
          map.set(key, rec)
          stats.recordsUpdated += 1
        } else {
          map.set(key, rec)
          stats.recordsAdded += 1
        }
      }
      const next = {
        ...base,
        month,
        updatedAt: nowMs,
        records: [...map.values()],
        coverage: mergeCoverage(base.coverage, incoming.coverage),
      }
      const changed = writeMonth(month, next, { nowMs })
      if (changed) {
        stats.changedMonths.push(month)
        stats.months += 1
      }
    }
    return stats
  }

  return {
    dir: root,
    listMonths,
    readMonth,
    writeMonth,
    loadAll,
    upsert,
    deleteRange,
    exportBackup,
    parseBackup,
    importBackup,
  }
}

export { latestDailyCovered, startOfMonth, endOfMonth, addDays, daysInclusive, RECORD_FIELDS }
