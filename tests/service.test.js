import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createUsageService,
  parseTokenInput,
  sanitizeConfig,
} from '../src/service.js'
import { cutoffFor } from '../src/scheduler.js'
import { msToParts } from '../src/time.js'
import { fakeRow, localMs, makeFakePlatform, sampleDaily, sampleDay } from './helpers.js'

const TOKEN = 'unit-test-secret-token-do-not-export'
const silent = { info() {}, warn() {}, error() {} }

function at(date, hhmm, seconds = 0) {
  const [h, m] = hhmm.split(':').map(Number)
  return localMs(date, h) + m * 60_000 + seconds * 1000
}

function setup(t, { now, platform = null, config = {}, envToken = '' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dsuc-service-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const fake = platform ?? makeFakePlatform({ hourly: (d, h) => sampleDay(h), daily: (d) => sampleDaily(d) })
  let current = now
  const service = createUsageService({
    dataDir: dir,
    fetchImpl: fake.fetchImpl,
    now: () => current,
    envToken,
    scheduleTimers: false,
    logger: silent,
    fetchOptions: { minRequestGapMs: 0, retryDelayMs: 0 },
  })
  return {
    dir,
    fake,
    service,
    setNow: (ms) => {
      current = ms
    },
    now: () => current,
  }
}

function recordCounts(service) {
  const counts = {}
  for (const month of service._test.store.listMonths()) {
    const doc = service._test.store.readMonth(month)
    counts[month] = {
      hourly: doc.records.filter((r) => r.hour !== null).length,
      daily: doc.records.filter((r) => r.hour === null).length,
      bytes: statSync(join(service.dataDir, `${month}.json`)).size,
    }
  }
  return counts
}

test('manual pull at 18:03 covers yesterday + today including the 18:00-19:00 bucket and backfills daily history', async (t) => {
  const now = at('2026-12-24', '18:03')
  const { service, fake, dir } = setup(t, { now, envToken: TOKEN })
  await service.setConfig({ initialBackfillDays: 30 })
  const result = await service.runPull({ reason: 'manual', nowMs: now })
  assert.equal(result.ok, true, result.error)
  assert.equal(result.cutoff, localMs('2026-12-24', 19))
  assert.equal(fake.calls.length, 8, 'two per-day hourly requests + two calendar-month daily chunks, each amount/cost')
  for (const call of fake.calls) {
    assert.equal(call.tz, '28800')
    assert.equal(call.authorization, `Bearer ${TOKEN}`)
  }
  const hourlyCalls = fake.calls.filter((c) => c.bucket === 3600)
  assert.equal(hourlyCalls.length, 4)
  assert.equal(fake.calls.filter((c) => c.bucket === 86400).length, 4)
  for (const call of hourlyCalls) {
    assert.equal(msToParts(call.startMs, 480).hour, 0, 'hourly start must align to local midnight')
    assert.equal(msToParts(call.endMs - 1, 480).date, msToParts(call.startMs, 480).date, 'hourly requests must not span local days')
    assert.equal(call.endMs % 3600000, 0, 'hourly end must align to a whole hour')
  }
  assert.deepEqual(
    [...new Set(hourlyCalls.map((c) => msToParts(c.startMs, 480).date))],
    ['2026-12-23', '2026-12-24'],
  )

  const state = await service.getState('week')
  assert.equal(state.ok, true)
  assert.equal(state.today.fromDate, '2026-12-24')
  assert.equal(state.today.totals.a, 19_171)
  assert.equal(state.today.totals.b, 9_500)
  assert.equal(state.today.totals.c, 4_921)
  assert.equal(state.today.totals.Q, 38)
  assert.ok(Math.abs(state.today.totals.R - 3.8) < 1e-12)
  assert.equal(state.today.coverage.expectedCells, 19)
  assert.equal(state.today.coverage.coveredCells, 19)
  assert.equal(state.today.coverage.complete, true)
  assert.equal(state.status.lastPullTime, localMs('2026-12-24', 19))
  assert.equal(state.status.lastSuccessAt, now)
  assert.equal(state.status.lastError, null)
  assert.equal(state.auth.hasToken, true)
  assert.equal(JSON.stringify(state).includes(TOKEN), false)

  const dayState = await service.getState('day')
  assert.equal(dayState.report.comparable, true)
  assert.notEqual(dayState.report.comparison.feePercent, null)
  assert.equal(dayState.report.notes.some((n) => n.includes('进行中')), true)
  assert.equal(dayState.chart.labels.length, 19)
  assert.equal(dayState.chart.labels[0], '00:00')
  assert.equal(dayState.chart.labels.at(-1), '18:00')

  const dec = service._test.store.readMonth('2026-12')
  const nov = service._test.store.readMonth('2026-11')
  assert.equal(dec.records.filter((r) => r.hour !== null).length, 43, '24h yesterday + 19h today')
  assert.equal(dec.records.filter((r) => r.hour === null).length, 22, 'Dec 1-22 daily fallback; Dec 23 is hourly')
  assert.equal(nov.records.filter((r) => r.hour === null).length, 7)
  assert.equal(dec.records.some((r) => r.date === '2026-12-24' && r.hour >= 19), false, 'no record beyond cutoff')
  assert.equal(dec.records.some((r) => r.date > '2026-12-24'), false)
  assert.deepEqual(dec.coverage.daily.map(({ fromDate, toDate }) => [fromDate, toDate]), [['2026-12-01', '2026-12-23']])
  assert.deepEqual(dec.coverage.hourly.map((x) => [x.date, x.fromHour, x.toHour]), [
    ['2026-12-23', 0, 23],
    ['2026-12-24', 0, 18],
  ])

  const exported = await service.exportBackup('json')
  assert.equal(exported.content.includes(TOKEN), false)
  assert.equal(exported.content.includes('credentials'), false)
  const stateFiles = readdirSync(dir).sort()
  assert.deepEqual(stateFiles, ['2026-11.json', '2026-12.json', 'config.json', 'meta.json'])
  assert.equal(stateFiles.includes('credentials.json'), false, 'env token needs no credential file')
  assert.equal(readFileSync(join(dir, 'config.json'), 'utf8').includes(TOKEN), false)
  const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'))
  assert.equal(JSON.stringify(meta).includes(TOKEN), false)
})

test('a second pull with unchanged data performs no month-file writes; scheduled pull can skip entirely', async (t) => {
  const now = at('2026-12-24', '18:03')
  const { service, fake, dir } = setup(t, { now, envToken: TOKEN })
  await service.runPull({ reason: 'manual', nowMs: now })
  const monthFiles = () => readdirSync(dir).filter((f) => /^\d{4}-\d{2}\.json$/.test(f))
  const before = new Map(monthFiles().map((f) => [f, readFileSync(join(dir, f), 'utf8')]))
  const beforeMtimes = new Map(monthFiles().map((f) => [f, statSync(join(dir, f)).mtimeMs]))
  const callsAfterFirst = fake.calls.length

  const second = await service.runPull({ reason: 'manual', nowMs: now })
  assert.equal(second.ok, true)
  assert.equal(second.recordsWritten, 0)
  assert.deepEqual(second.changedMonths, [])
  assert.equal(second.dailyRange, null)
  assert.equal(fake.calls.length - callsAfterFirst, 4, 'manual refresh checks both hourly days; daily tail already covered')
  for (const [name, content] of before) {
    assert.equal(readFileSync(join(dir, name), 'utf8'), content, `${name} unchanged`)
    assert.equal(statSync(join(dir, name)).mtimeMs, beforeMtimes.get(name), `${name} mtime unchanged`)
  }

  const callsBeforeSkipped = fake.calls.length
  const scheduled = await service.runPull({ reason: 'schedule', nowMs: now })
  assert.equal(scheduled.upToDate, true)
  assert.equal(fake.calls.length, callsBeforeSkipped)
})

test('a daily request answered with hourly buckets is aggregated without failing', async (t) => {
  const now = at('2026-12-25', '01:00')
  const platform = makeFakePlatform({
    hourly: (d, h) => sampleDay(h),
    daily: (d) => sampleDaily(d),
    hourlyOnDaily: true,
  })
  const { service, fake } = setup(t, { now, envToken: TOKEN, platform })
  await service.setConfig({ initialBackfillDays: 2 })
  const result = await service.runPull({ reason: 'manual', nowMs: now })
  assert.equal(result.ok, true, result.error)
  assert.equal(result.cutoff, localMs('2026-12-25', 2))
  assert.equal(fake.calls.filter((c) => c.bucket === 86400).length, 2, 'daily request: amount + cost')
  assert.equal(fake.calls.filter((c) => c.bucket === 3600).length, 4, 'hourly requests for Dec 24 + Dec 25 00:00-01:00')

  const dec = service._test.store.readMonth('2026-12')
  const d23 = dec.records.find((r) => r.date === '2026-12-23' && r.hour === null)
  assert.ok(d23, 'Dec 23 daily row must be built from hourly fallback')
  assert.deepEqual(
    [d23.a, d23.b, d23.c, d23.d, d23.Q, Math.round(d23.R * 100)],
    [24276, 12000, 6276, 42552, 48, 480],
  )
  assert.equal(dec.records.filter((r) => r.date === '2026-12-24' && r.hour !== null).length, 24)
  assert.equal(dec.records.some((r) => r.date === '2026-12-24' && r.hour === null), false, 'hourly-complete day is not duplicated as daily')
  assert.equal(dec.records.some((r) => r.date === '2026-12-25' && r.hour === 0 && r.a === 1000), true, 'newest hour is stored')
  const meta = JSON.parse(readFileSync(join(service.dataDir, 'meta.json'), 'utf8'))
  assert.equal(meta.lastError, null)
  assert.equal(meta.lastSuccessAt, now)
})

test('the latest hour is included, rewritten by the next pull, and safe only after the following hour', async (t) => {
  let hourZeroA = 10
  const platform = makeFakePlatform({
    hourly: (d, h) => d === '2026-12-25' && h === 0
      ? fakeRow({ a: hourZeroA, b: 0, c: 0, Q: 1, R: 0.2 })
      : sampleDay(h),
    daily: (d) => sampleDaily(d),
  })
  const t1 = at('2026-12-25', '01:00')
  const t2 = at('2026-12-25', '01:30')
  const t3 = at('2026-12-25', '02:00')
  const { service, setNow } = setup(t, { now: t1, envToken: TOKEN, platform })
  await service.setConfig({ initialBackfillDays: 0 })

  const p1 = await service.runPull({ reason: 'manual', nowMs: t1 })
  assert.equal(p1.ok, true, p1.error)
  assert.equal(p1.cutoff, localMs('2026-12-25', 2))
  let state = await service.getState('day')
  assert.equal(state.today.coverage.expectedCells, 2)
  assert.equal(state.today.coverage.coveredCells, 2)
  assert.equal(state.today.totals.a, 10 + sampleDay(1).a, 'completed hour and current partial hour are both present')

  setNow(t2)
  hourZeroA = 11
  const p2 = await service.runPull({ reason: 'manual', nowMs: t2 })
  assert.equal(p2.ok, true, p2.error)
  assert.equal(p2.cutoff, localMs('2026-12-25', 2))
  state = await service.getState('day')
  assert.equal(state.today.totals.a, 11 + sampleDay(1).a, 'same hours are overwritten before the next hour')

  setNow(t3)
  hourZeroA = 12
  const p3 = await service.runPull({ reason: 'manual', nowMs: t3 })
  assert.equal(p3.ok, true, p3.error)
  assert.equal(p3.cutoff, localMs('2026-12-25', 3))
  state = await service.getState('day')
  assert.equal(state.today.coverage.expectedCells, 3)
  assert.equal(state.today.coverage.coveredCells, 3)
  assert.equal(state.today.totals.a, 12 + sampleDay(1).a + sampleDay(2).a, '00:00-01:00, 01:00-02:00 and the current 02:00-03:00 are present')
})

test('a failed pull keeps previous data and watermark, marks offline cache, and a later pull recovers', async (t) => {
  let failing = false
  const platform = makeFakePlatform({
    hourly: (d, h) => sampleDay(h),
    daily: (d) => sampleDaily(d),
    onRequest() {
      return failing ? { status: 500, body: { code: 500 } } : null
    },
  })
  const now = at('2026-12-24', '18:03')
  const { service, dir, setNow } = setup(t, { now, envToken: TOKEN, platform })
  const first = await service.runPull({ reason: 'manual', nowMs: now })
  assert.equal(first.ok, true)
  const stateBefore = await service.getState('day')
  failing = true
  const later = at('2026-12-24', '19:10')
  setNow(later)
  const failed = await service.runPull({ reason: 'manual', nowMs: later })
  assert.equal(failed.ok, false)
  assert.equal(failed.code, 'PULL_FAILED')
  assert.match(failed.error, /HTTP 500/)
  const stateAfter = await service.getState('day')
  assert.equal(stateAfter.status.lastPullTime, stateBefore.status.lastPullTime)
  assert.equal(stateAfter.status.lastSuccessAt, stateBefore.status.lastSuccessAt)
  assert.equal(stateAfter.status.offline, true)
  assert.equal(stateAfter.today.totals.R, stateBefore.today.totals.R)
  assert.equal(service._test.store.readMonth('2026-12').records.some((r) => r.date === '2026-12-24' && r.hour === 19), false)
  const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'))
  assert.match(meta.lastError.message, /HTTP 500/)

  failing = false
  const recovered = await service.runPull({ reason: 'manual', nowMs: later })
  assert.equal(recovered.ok, true, recovered.error)
  assert.equal(recovered.cutoff, localMs('2026-12-24', 20))
  assert.equal(recovered.recordsWritten, 1)
  const stateRecovered = await service.getState('day')
  assert.equal(stateRecovered.status.offline, false)
  assert.equal(stateRecovered.status.lastError, null)
  assert.equal(stateRecovered.status.lastPullTime, localMs('2026-12-24', 20))
  assert.ok(stateRecovered.today.totals.R > stateBefore.today.totals.R)
  assert.equal(stateRecovered.today.coverage.expectedCells, 20)
})

test('a missing token produces a setup state without network requests or dirty metadata', async (t) => {
  const now = at('2026-12-24', '18:03')
  const { service, fake, dir } = setup(t, { now })
  const before = readdirSync(dir)
  const result = await service.runPull({ reason: 'manual', nowMs: now })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'NO_TOKEN')
  assert.equal(fake.calls.length, 0)
  assert.deepEqual(readdirSync(dir), before)
  const state = await service.getState('week')
  assert.equal(state.auth.hasToken, false)
  assert.equal(state.today.hasData, false)
  assert.equal(state.today.metrics.unitRequests.display, 'N/A')
  assert.equal(state.today.coverage.complete, true)
})

test('history survives a restart and credential writes/clears stay local', async (t) => {
  const now = at('2026-12-24', '18:03')
  const first = setup(t, { now })
  await first.service.setToken(JSON.stringify({ value: TOKEN, __version: '0' }))
  assert.equal((await first.service.runPull({ reason: 'manual', nowMs: now })).ok, true)
  const stateBefore = await first.service.getState('day')
  assert.equal(stateBefore.auth.source, 'local')
  const credPath = join(first.dir, 'credentials.json')
  assert.equal(JSON.parse(readFileSync(credPath, 'utf8')).token, TOKEN)
  assert.equal(readFileSync(credPath, 'utf8').includes(TOKEN), true)
  assert.equal(JSON.stringify(await first.service.exportBackup('json')).includes(TOKEN), false)

  const second = createUsageService({
    dataDir: first.dir,
    envToken: '',
    fetchImpl: makeFakePlatform().fetchImpl,
    now: () => now,
    scheduleTimers: false,
    logger: silent,
  })
  await second.init()
  const stateAfter = await second.getState('day')
  assert.equal(stateAfter.today.totals.R, stateBefore.today.totals.R)
  assert.equal(stateAfter.today.totals.a, stateBefore.today.totals.a)
  assert.equal(stateAfter.status.lastPullTime, stateBefore.status.lastPullTime)
  assert.equal(stateAfter.auth.hasToken, true)
  await second.clearToken()
  const cleared = await second.getState('day')
  assert.equal(cleared.auth.hasToken, false)
  assert.equal(cleared.today.totals.R, stateBefore.today.totals.R, 'clearing token keeps history')
  second.dispose()
})

test('01:00 on Jan 1 closes Dec 31 into the old month file and stores the newest hour in the new month', async (t) => {
  const now = at('2027-01-01', '01:00')
  const { service, dir } = setup(t, { now, envToken: TOKEN })
  await service.setConfig({ initialBackfillDays: 3 })
  const result = await service.runPull({ reason: 'manual', nowMs: now })
  assert.equal(result.ok, true, result.error)
  assert.equal(result.cutoff, localMs('2027-01-01', 2))
  assert.deepEqual(readdirSync(dir).filter((f) => /^\d{4}-\d{2}\.json$/.test(f)).sort(), ['2026-12.json', '2027-01.json'])
  const dec = service._test.store.readMonth('2026-12')
  assert.equal(dec.records.filter((r) => r.date === '2026-12-31' && r.hour !== null).length, 24)
  assert.equal(dec.records.some((r) => r.date === '2026-12-31' && r.hour === 23 && r.Q === 2), true)
  assert.equal(dec.coverage.hourly.some((x) => x.date === '2026-12-31' && x.fromHour === 0 && x.toHour === 23), true)
  assert.equal(dec.records.filter((r) => r.hour === null).map((r) => r.date).join(','), '2026-12-29,2026-12-30')
  const state = await service.getState('month')
  assert.equal(state.anchorDate, '2027-01-01')
  assert.equal(state.today.hasData, true)
  assert.equal(state.today.coverage.expectedCells, 2)
  assert.equal(state.week.hasData, true)
  assert.ok(Math.abs(state.week.totals.R - (2.4 * 2 + 4.8 + 0.4)) < 1e-9, 'Dec 29-30 daily + Dec 31 hourly + Jan 1 hours 0-1')
  assert.equal(state.report.previous.fromDate, '2026-12-01')
  assert.equal(state.report.previous.hasData, true)
  assert.equal(state.report.previous.coverage.complete, false)
  assert.equal(state.report.comparison.feePercent, null)
  assert.equal(state.months.join(','), '2026-12,2027-01')
})

test('config and token validation are strict where needed and clamps where documented', async (t) => {
  assert.throws(() => sanitizeConfig({ intervalHours: 5 }), /仅支持/)
  assert.throws(() => sanitizeConfig({ weekStart: 7 }), /周起始日/)
  assert.throws(() => sanitizeConfig({ decimals: 'x' }), /小数位/)
  const clamped = sanitizeConfig({ decimals: { unitRequests: 9, cacheHitRate: -1 } })
  assert.equal(clamped.decimals.unitRequests, 3)
  assert.equal(clamped.decimals.cacheHitRate, 0)
  assert.equal(clamped.decimals.unitOutput, 1)
  assert.equal(clamped.intervalHours, 6)
  assert.equal(parseTokenInput(`Bearer ${TOKEN}`), TOKEN)
  assert.equal(parseTokenInput(JSON.stringify({ value: TOKEN, __version: '0' })), TOKEN)
  assert.equal(parseTokenInput(JSON.stringify({ user_token: TOKEN })), TOKEN)
  assert.throws(() => parseTokenInput('short'), /格式无效/)
  assert.throws(() => parseTokenInput('{"value":""}'), /格式无效/)
  const now = at('2026-12-24', '18:03')
  const { service, dir } = setup(t, { now })
  await assert.rejects(() => service.setConfig({ intervalHours: 5 }), /仅支持/)
  await service.setConfig({ intervalHours: 12, decimals: 2, weekStart: 0, budgetEnabled: true, dailyBudget: 3.5, monthlyBudget: 20 })
  const state = await service.getState('week')
  assert.equal(state.config.intervalHours, 12)
  assert.equal(state.config.decimals.cacheHitRate, 2)
  assert.equal(state.status.nextPullAt, nextAfter(now, 12))
  assert.equal(readFileSync(join(dir, 'config.json'), 'utf8').includes(TOKEN), false)
  assert.equal(JSON.stringify(state).includes(TOKEN), false, 'state never contains the token secret')
  assert.equal(Object.prototype.hasOwnProperty.call(state.auth, 'token'), false)
  service.dispose()
})

test('an imported backup without pull metadata is still visible via its coverage watermark', async (t) => {
  const now = at('2026-12-24', '18:03')
  const source = setup(t, { now })
  source.service._test.store.upsert(
    [
      {
        date: '2026-12-23',
        hour: null,
        a: 1000,
        b: 100,
        c: 10,
        d: 1110,
        Q: 5,
        R: 2.4,
        complete: true,
        source: 'fixture',
        pulledAt: 1,
      },
    ],
    { daily: [{ fromDate: '2026-12-23', toDate: '2026-12-23', pulledAt: 1 }], hourly: [] },
    { nowMs: 1 },
  )
  const backup = await source.service.exportBackup('json')
  const target = setup(t, { now })
  const stats = await target.service.importBackup({ format: 'json', content: backup.content, mode: 'merge' })
  assert.equal(stats.recordsAdded, 1)
  const state = await target.service.getState('week')
  assert.equal(state.status.lastPullTime, null, 'import must not pretend a live pull happened')
  assert.equal(state.status.lastPullText, '2026-12-24 00:00')
  assert.equal(state.week.hasData, true)
  assert.equal(state.week.totals.R, 2.4)
  assert.equal(state.week.coverage.complete, false)
  assert.equal(state.week.coverage.coveredCells, 1)
  assert.equal(state.week.coverage.expectedCells, 3)
  assert.equal(state.auth.hasToken, false, 'import does not import credentials')
})

test('raising history backfill days fills newly included older daily gaps on the next pull', async (t) => {
  const now = at('2026-12-24', '18:03')
  const { service, fake } = setup(t, { now, envToken: TOKEN })
  await service.setConfig({ initialBackfillDays: 2 })
  const first = await service.runPull({ reason: 'manual', nowMs: now })
  assert.equal(first.ok, true, first.error)
  assert.equal(first.dailyRange, '2026-12-22~2026-12-23')
  const beforeCalls = fake.calls.length
  const beforeDoc = service._test.store.readMonth('2026-12')
  assert.deepEqual(beforeDoc.coverage.daily.map(({ fromDate, toDate }) => [fromDate, toDate]), [['2026-12-22', '2026-12-23']])
  assert.equal(beforeDoc.records.filter((r) => r.hour === null).length, 1, 'Dec 22 daily; Dec 23 is hourly')

  await service.setConfig({ initialBackfillDays: 5 })
  const second = await service.runPull({ reason: 'manual', nowMs: now })
  assert.equal(second.ok, true, second.error)
  assert.equal(second.dailyRange, '2026-12-19~2026-12-21')
  assert.equal(fake.calls.length - beforeCalls, 6, '4 hourly checks + amount/cost for the newly included older days')
  const afterDoc = service._test.store.readMonth('2026-12')
  assert.deepEqual(afterDoc.coverage.daily.map(({ fromDate, toDate }) => [fromDate, toDate]), [['2026-12-19', '2026-12-23']])
  assert.deepEqual(
    afterDoc.records.filter((r) => r.hour === null).map((r) => r.date),
    ['2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22'],
  )
})

test('every service start triggers an immediate pull even when the watermark is already current', async (t) => {
  const now = at('2026-12-25', '05:11')
  const platform = makeFakePlatform({
    hourly: (d, h) => sampleDay(h),
    daily: (d) => sampleDaily(d),
  })
  const dir = mkdtempSync(join(tmpdir(), 'dsuc-startup-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const first = createUsageService({
    dataDir: dir,
    fetchImpl: platform.fetchImpl,
    now: () => now,
    envToken: TOKEN,
    scheduleTimers: false,
    logger: silent,
    fetchOptions: { minRequestGapMs: 0, retryDelayMs: 0 },
  })
  await first.setConfig({ initialBackfillDays: 0 })
  const pull = await first.runPull({ reason: 'manual', nowMs: now })
  assert.equal(pull.ok, true, pull.error)
  const callsBeforeStart = platform.calls.length
  const metaBefore = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'))
  assert.equal(metaBefore.lastPullTime, localMs('2026-12-25', 6))

  const second = createUsageService({
    dataDir: dir,
    fetchImpl: platform.fetchImpl,
    now: () => now,
    envToken: TOKEN,
    scheduleTimers: true,
    catchUpDelayMs: 0,
    logger: silent,
    fetchOptions: { minRequestGapMs: 0, retryDelayMs: 0 },
  })
  await second.start()
  await new Promise((resolve) => setTimeout(resolve, 80))
  const metaAfter = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'))
  assert.ok(platform.calls.length > callsBeforeStart, 'startup must contact the platform even when up to date')
  assert.equal(metaAfter.lastPullTime, metaBefore.lastPullTime)
  assert.equal(metaAfter.lastPullReason, 'startup')
  second.dispose()
})

function nextAfter(nowMs, intervalHours) {
  // 18:03 with 12h schedule -> 01:00 next day
  return localMs('2026-12-25', 1)
}
