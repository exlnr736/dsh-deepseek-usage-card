import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  FIRST_HOLIDAY_CHECK_AT,
  compareHolidayVersions,
  createHolidayUpdater,
  holidayCachePath,
  holidayCheckInstantForYear,
  lastHolidayCheckDueAt,
  parseHolidayDocument,
} from '../src/holiday-updater.js'
import { PEAK_CALENDAR_VERSION, PEAK_HOLIDAY_DAYS, PEAK_RANGES } from '../src/peak.js'
import { localMs } from './helpers.js'

const silent = { info() {}, warn() {}, error() {} }

test('holiday check is due once per year at Beijing Dec 31 noon', () => {
  assert.equal(lastHolidayCheckDueAt(localMs('2026-12-25', 12)), null)
  assert.equal(lastHolidayCheckDueAt(localMs('2027-12-31', 11)), null)
  assert.equal(lastHolidayCheckDueAt(localMs('2027-12-31', 12)), FIRST_HOLIDAY_CHECK_AT)
  assert.equal(lastHolidayCheckDueAt(localMs('2028-01-01', 0)), FIRST_HOLIDAY_CHECK_AT)
  assert.equal(lastHolidayCheckDueAt(localMs('2028-12-31', 12)), holidayCheckInstantForYear(2028))
  assert.equal(lastHolidayCheckDueAt(localMs('2029-01-01', 0)), holidayCheckInstantForYear(2028))
})

test('bundled holiday data matches built-in table and validation rejects bad ranges', () => {
  const raw = JSON.parse(readFileSync(new URL('../data/holidays.json', import.meta.url), 'utf8'))
  const parsed = parseHolidayDocument(raw, 'repo')
  assert.equal(parsed.version, PEAK_CALENDAR_VERSION)
  assert.deepEqual(parsed.ranges, PEAK_RANGES.map(([from, to]) => [from, to]))
  assert.equal(PEAK_HOLIDAY_DAYS.has('2027-10-01'), true)
  assert.equal(compareHolidayVersions('2028.1.1', '2027.12.31'), 1)
  assert.equal(compareHolidayVersions('2026.11.1', '2026.11.1'), 0)
  assert.equal(compareHolidayVersions('2026.2.1', '2026.11.1'), -1)
  assert.throws(() => parseHolidayDocument({ version: 'x', ranges: [['2028-01-01', '2028-01-02']] }), /版本/)
  assert.throws(() => parseHolidayDocument({ version: '2028.1.1', ranges: [['2028-02-31', '2028-03-01']] }), /日期/)
  assert.throws(() => parseHolidayDocument({ version: '2028.1.1', ranges: [['2028-03-02', '2028-03-01']] }), /日期/)
  assert.throws(() => parseHolidayDocument({ version: '2028.1.1', ranges: [['2027-01-01', '2029-01-01']] }), /过长/)
})

test('startup-only holiday check updates, caches, and does not refetch after the same due cycle', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsuc-holiday-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const nowMs = localMs('2028-01-05', 12)
  const remote = {
    version: '2028.1.1',
    updated: '2027-11-01',
    ranges: [...PEAK_RANGES.map(([from, to]) => [from, to]), ['2028-01-01', '2028-01-03'], ['2028-10-01', '2028-10-07']],
  }
  let calls = 0
  let applied = null
  const fetchImpl = async () => {
    calls += 1
    return new Response(JSON.stringify(remote), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const first = createHolidayUpdater({ dataDir: dir, fetchImpl, now: () => nowMs, logger: silent, applyRanges: (ranges) => { applied = ranges } })
  const result = await first.start()
  assert.equal(result.ok, true)
  assert.equal(result.updated, true)
  assert.equal(calls, 1)
  assert.deepEqual(applied, remote.ranges)
  assert.equal(first.getActive().version, '2028.1.1')
  const cache = JSON.parse(readFileSync(holidayCachePath(dir), 'utf8'))
  assert.equal(cache.version, '2028.1.1')
  assert.equal(cache.lastCheckAt, nowMs)

  let secondApplied = null
  const second = createHolidayUpdater({
    dataDir: dir,
    fetchImpl: async () => { throw new Error('must not fetch again in the same due cycle') },
    now: () => nowMs,
    logger: silent,
    applyRanges: (ranges) => { secondApplied = ranges },
  })
  assert.equal(await second.start(), null)
  assert.equal(second.getActive().version, '2028.1.1')
  assert.deepEqual(secondApplied, remote.ranges)
})

test('failed holiday check keeps the built-in table and writes no check record', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsuc-holiday-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  let applied = null
  const updater = createHolidayUpdater({
    dataDir: dir,
    fetchImpl: async () => { throw new Error('offline') },
    now: () => localMs('2028-01-05', 12),
    logger: silent,
    applyRanges: (ranges) => { applied = ranges },
  })
  const result = await updater.start()
  assert.equal(result.ok, false)
  assert.equal(result.updated, false)
  assert.equal(updater.getActive().version, PEAK_CALENDAR_VERSION)
  assert.deepEqual(applied, PEAK_RANGES.map(([from, to]) => [from, to]))
  assert.equal(existsSync(holidayCachePath(dir)), false)
})

test('no holiday network request is made before the first due date', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsuc-holiday-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  let calls = 0
  let applied = null
  const updater = createHolidayUpdater({
    dataDir: dir,
    fetchImpl: async () => { calls += 1; return new Response('{}', { status: 200 }) },
    now: () => localMs('2026-12-25', 12),
    logger: silent,
    applyRanges: (ranges) => { applied = ranges },
  })
  assert.equal(await updater.start(), null)
  assert.equal(calls, 0)
  assert.deepEqual(applied, PEAK_RANGES.map(([from, to]) => [from, to]))
  assert.equal(updater.getActive().version, PEAK_CALENDAR_VERSION)
})

test('a same-version holiday response records the check without replacing ranges', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsuc-holiday-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const nowMs = localMs('2028-01-05', 12)
  let calls = 0
  const updater = createHolidayUpdater({
    dataDir: dir,
    fetchImpl: async () => {
      calls += 1
      return new Response(JSON.stringify({ version: PEAK_CALENDAR_VERSION, ranges: PEAK_RANGES }), { status: 200 })
    },
    now: () => nowMs,
    logger: silent,
    applyRanges: () => {},
  })
  const result = await updater.start()
  assert.equal(result.ok, true)
  assert.equal(result.updated, false)
  assert.equal(calls, 1)
  const cache = JSON.parse(readFileSync(holidayCachePath(dir), 'utf8'))
  assert.equal(cache.version, PEAK_CALENDAR_VERSION)
  assert.equal(cache.lastCheckAt, nowMs)
  assert.equal(await updater.checkForUpdate().then((r) => r.updated), false)
})

test('a newer holiday table that drops existing dates is rejected', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsuc-holiday-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  let applied = null
  const updater = createHolidayUpdater({
    dataDir: dir,
    fetchImpl: async () => new Response(JSON.stringify({
      version: '2028.1.1',
      ranges: [['2028-01-01', '2028-01-03']],
    }), { status: 200 }),
    now: () => localMs('2028-01-05', 12),
    logger: silent,
    applyRanges: (ranges) => { applied = ranges },
  })
  const result = await updater.start()
  assert.equal(result.ok, false)
  assert.equal(result.updated, false)
  assert.match(result.error, /缺少已有日期/)
  assert.equal(updater.getActive().version, PEAK_CALENDAR_VERSION)
  assert.deepEqual(applied, PEAK_RANGES.map(([from, to]) => [from, to]))
  assert.equal(existsSync(holidayCachePath(dir)), false)
})

test('a hand-edited cache that drops existing dates is ignored', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsuc-holiday-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(holidayCachePath(dir), JSON.stringify({
    version: '2028.1.1',
    updated: '2027-11-01',
    ranges: [['2028-01-01', '2028-01-03']],
    lastCheckAt: localMs('2028-01-05', 12),
  }))
  let calls = 0
  let applied = null
  const updater = createHolidayUpdater({
    dataDir: dir,
    fetchImpl: async () => { calls += 1; return new Response('{}', { status: 200 }) },
    now: () => localMs('2026-12-25', 12),
    logger: silent,
    applyRanges: (ranges) => { applied = ranges },
  })
  assert.equal(await updater.start(), null)
  assert.equal(calls, 0)
  assert.equal(updater.getActive().version, PEAK_CALENDAR_VERSION)
  assert.deepEqual(applied, PEAK_RANGES.map(([from, to]) => [from, to]))
})

test('invalid cache JSON is ignored without throwing or starting a network request early', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsuc-holiday-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(holidayCachePath(dir), '{not json')
  let calls = 0
  let applied = null
  const updater = createHolidayUpdater({
    dataDir: dir,
    fetchImpl: async () => { calls += 1; return new Response('{}', { status: 200 }) },
    now: () => localMs('2026-12-25', 12),
    logger: silent,
    applyRanges: (ranges) => { applied = ranges },
  })
  assert.equal(await updater.start(), null)
  assert.equal(calls, 0)
  assert.equal(updater.getActive().version, PEAK_CALENDAR_VERSION)
  assert.deepEqual(applied, PEAK_RANGES.map(([from, to]) => [from, to]))
})

test('HTTP and malformed-JSON responses keep the current table', async (t) => {
  for (const [label, response] of [
    ['404', new Response('not found', { status: 404 })],
    ['HTML', new Response('<html>blocked</html>', { status: 200 })],
    ['array', new Response('[]', { status: 200 })],
  ]) {
    const dir = mkdtempSync(join(tmpdir(), 'dsuc-holiday-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    let applied = null
    const updater = createHolidayUpdater({
      dataDir: dir,
      fetchImpl: async () => response,
      now: () => localMs('2028-01-05', 12),
      logger: silent,
      applyRanges: (ranges) => { applied = ranges },
    })
    const result = await updater.start()
    assert.equal(result.ok, false, label)
    assert.equal(result.updated, false, label)
    assert.equal(updater.getActive().version, PEAK_CALENDAR_VERSION, label)
    assert.deepEqual(applied, PEAK_RANGES.map(([from, to]) => [from, to]), label)
    assert.equal(existsSync(holidayCachePath(dir)), false, label)
  }
})

test('a missing data directory is created when a valid update arrives', async (t) => {
  const parent = mkdtempSync(join(tmpdir(), 'dsuc-holiday-'))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  const dir = join(parent, 'nested', 'state')
  const nowMs = localMs('2028-01-05', 12)
  const remote = {
    version: '2028.1.1',
    ranges: [...PEAK_RANGES.map(([from, to]) => [from, to]), ['2028-01-01', '2028-01-03']],
  }
  const updater = createHolidayUpdater({
    dataDir: dir,
    fetchImpl: async () => new Response(JSON.stringify(remote), { status: 200 }),
    now: () => nowMs,
    logger: silent,
    applyRanges: () => {},
  })
  const result = await updater.start()
  assert.equal(result.ok, true)
  assert.equal(JSON.parse(readFileSync(holidayCachePath(dir), 'utf8')).version, '2028.1.1')
})

test('a cache timestamp far in the future does not suppress the due check', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsuc-holiday-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const nowMs = localMs('2028-01-05', 12)
  writeFileSync(holidayCachePath(dir), JSON.stringify({
    version: PEAK_CALENDAR_VERSION,
    ranges: PEAK_RANGES,
    lastCheckAt: nowMs + 10 * 365 * 24 * 60 * 60 * 1000,
  }))
  let calls = 0
  const updater = createHolidayUpdater({
    dataDir: dir,
    fetchImpl: async () => {
      calls += 1
      return new Response(JSON.stringify({ version: PEAK_CALENDAR_VERSION, ranges: PEAK_RANGES }), { status: 200 })
    },
    now: () => nowMs,
    logger: silent,
    applyRanges: () => {},
  })
  const result = await updater.start()
  assert.equal(result.ok, true)
  assert.equal(calls, 1)
  assert.equal(updater.getActive().lastCheckAt, nowMs)
})

test('a storage write failure keeps the current table and reports an error', async (t) => {
  const parent = mkdtempSync(join(tmpdir(), 'dsuc-holiday-'))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  const notADir = join(parent, 'state-file')
  writeFileSync(notADir, 'not a directory')
  let applied = null
  const updater = createHolidayUpdater({
    dataDir: notADir,
    fetchImpl: async () => new Response(JSON.stringify({
      version: '2028.1.1',
      ranges: [...PEAK_RANGES.map(([from, to]) => [from, to]), ['2028-01-01', '2028-01-03']],
    }), { status: 200 }),
    now: () => localMs('2028-01-05', 12),
    logger: silent,
    applyRanges: (ranges) => { applied = ranges },
  })
  const result = await updater.start()
  assert.equal(result.ok, false)
  assert.equal(result.updated, false)
  assert.equal(updater.getActive().version, PEAK_CALENDAR_VERSION)
  assert.deepEqual(applied, PEAK_RANGES.map(([from, to]) => [from, to]))
})

test('start twice does not fetch twice, and dispose during a fetch blocks applying its result', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsuc-holiday-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  let calls = 0
  let resolveFetch
  const updater = createHolidayUpdater({
    dataDir: dir,
    fetchImpl: () => {
      calls += 1
      return new Promise((resolve) => { resolveFetch = resolve })
    },
    now: () => localMs('2028-01-05', 12),
    logger: silent,
    applyRanges: () => {},
  })
  const first = updater.start()
  const second = updater.start()
  assert.equal(await second, null)
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(calls, 1)
  updater.dispose()
  resolveFetch(new Response(JSON.stringify({
    version: '2028.1.1',
    ranges: [...PEAK_RANGES.map(([from, to]) => [from, to]), ['2028-01-01', '2028-01-03']],
  }), { status: 200 }))
  const result = await first
  assert.equal(result.ok, false)
  assert.equal(updater.getActive().version, PEAK_CALENDAR_VERSION)
  assert.equal(existsSync(holidayCachePath(dir)), false)
})

test('a stalled holiday source times out and keeps the current table', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsuc-holiday-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  let applied = null
  const updater = createHolidayUpdater({
    dataDir: dir,
    timeoutMs: 20,
    fetchImpl: (_url, options) => new Promise((_resolve, reject) => {
      const signal = options && options.signal
      if (!signal) return reject(new Error('test fetch requires a signal'))
      if (signal.aborted) return reject(new Error('aborted'))
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
    }),
    now: () => localMs('2028-01-05', 12),
    logger: silent,
    applyRanges: (ranges) => { applied = ranges },
  })
  const result = await updater.start()
  assert.equal(result.ok, false)
  assert.equal(result.updated, false)
  assert.match(result.error, /超时/)
  assert.equal(updater.getActive().version, PEAK_CALENDAR_VERSION)
  assert.deepEqual(applied, PEAK_RANGES.map(([from, to]) => [from, to]))
  assert.equal(existsSync(holidayCachePath(dir)), false)
})
