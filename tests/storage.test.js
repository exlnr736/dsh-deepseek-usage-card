import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStore, normalizeRecord } from '../src/storage.js'

function tempStore(t) {
  const dir = mkdtempSync(join(tmpdir(), 'dsuc-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return { dir, store: createStore(dir) }
}

const rec = (date, hour, x = {}) => ({
  date,
  hour,
  a: 100,
  b: 50,
  c: 20,
  d: 170,
  Q: 1,
  R: 0.25,
  complete: true,
  source: 'test',
  pulledAt: 1000,
  ...x,
})

const covDaily = (fromDate, toDate) => ({ fromDate, toDate, pulledAt: 1000 })
const covHourly = (date, fromHour = 0, toHour = 23) => ({ date, fromHour, toHour, pulledAt: 1000 })

test('Q=0 records are not written and unchanged data does not rewrite the month file', (t) => {
  const { dir, store } = tempStore(t)
  const first = store.upsert(
    [rec('2026-12-24', 1), rec('2026-12-24', 2, { Q: 0, R: 3 }), rec('2026-12-24', 1, { pulledAt: 1000 })],
    { daily: [], hourly: [covHourly('2026-12-24', 0, 16)] },
    { nowMs: 1000 },
  )
  assert.equal(first.writtenRecords, 1)
  assert.equal(first.skippedZero, 1)
  assert.deepEqual(first.changedMonths, ['2026-12'])
  const doc = store.readMonth('2026-12')
  assert.equal(doc.records.length, 1)
  assert.equal(doc.records[0].hour, 1)
  assert.deepEqual(doc.coverage.hourly, [{ date: '2026-12-24', fromHour: 0, toHour: 16, pulledAt: 1000 }])
  const path = join(dir, '2026-12.json')
  const before = readFileSync(path, 'utf8')
  const mtimeBefore = statSync(path).mtimeMs

  const second = store.upsert(
    [rec('2026-12-24', 1, { pulledAt: 9999 })],
    { daily: [], hourly: [covHourly('2026-12-24', 0, 16)] },
    { nowMs: 9999 },
  )
  assert.equal(second.writtenRecords, 0)
  assert.equal(second.changedMonths.length, 0)
  assert.equal(readFileSync(path, 'utf8'), before)
  assert.equal(statSync(path).mtimeMs, mtimeBefore)

  const grown = store.upsert([], { daily: [], hourly: [covHourly('2026-12-24', 0, 16)] }, { nowMs: 10000 })
  assert.equal(grown.changedMonths.length, 0, 'coverage-only timestamp should not rewrite')
  const expanded = store.upsert([], { daily: [], hourly: [covHourly('2026-12-24', 17, 17)] }, { nowMs: 11000 })
  assert.deepEqual(expanded.changedMonths, ['2026-12'])
  assert.deepEqual(store.readMonth('2026-12').coverage.hourly[0].toHour, 17)
})

test('a changed hourly value replaces the old record without duplicating the key', (t) => {
  const { store } = tempStore(t)
  store.upsert([rec('2026-12-24', 5, { R: 0.25 })], { hourly: [covHourly('2026-12-24', 5, 5)], daily: [] }, { nowMs: 1 })
  const changed = store.upsert([rec('2026-12-24', 5, { R: 0.3 })], { hourly: [], daily: [] }, { nowMs: 2 })
  assert.equal(changed.writtenRecords, 1)
  const doc = store.readMonth('2026-12')
  assert.equal(doc.records.length, 1)
  assert.equal(doc.records[0].R, 0.3)
})

test('corrupt month files are quarantined and a new file continues', (t) => {
  const { dir, store } = tempStore(t)
  const path = join(dir, '2026-12.json')
  writeFileSync(path, '{ definitely not json', 'utf8')
  const bad = store.readMonth('2026-12')
  assert.equal(bad.corrupt, true)
  assert.equal(bad.records.length, 0)
  assert.equal(bad.quarantinedTo.startsWith(path + '.corrupt-'), true)
  const files = readdirSync(dir)
  assert.equal(files.some((f) => f.startsWith('2026-12.json.corrupt-')), true)
  assert.equal(files.includes('2026-12.json'), false)
  const written = store.upsert([rec('2026-12-24', 1)], { daily: [], hourly: [covHourly('2026-12-24', 1, 1)] }, { nowMs: 5 })
  assert.deepEqual(written.changedMonths, ['2026-12'])
  assert.equal(store.readMonth('2026-12').records.length, 1)
})

test('deleting a date range removes records and trims coverage; deleting all removes the month file', (t) => {
  const { dir, store } = tempStore(t)
  store.upsert(
    [rec('2026-12-01', 1), rec('2026-12-15', 2), rec('2026-12-31', 3), rec('2027-01-01', 1)],
    { daily: [covDaily('2026-12-01', '2026-12-31'), covDaily('2027-01-01', '2027-01-01')], hourly: [] },
    { nowMs: 1 },
  )
  const mid = store.deleteRange('2026-12-10', '2026-12-20', { nowMs: 2 })
  assert.equal(mid.deletedRecords, 1)
  assert.equal(mid.removedFiles, 0)
  const doc = store.readMonth('2026-12')
  assert.deepEqual(doc.records.map((r) => r.date), ['2026-12-01', '2026-12-31'])
  assert.deepEqual(doc.coverage.daily.map(({ fromDate, toDate }) => [fromDate, toDate]), [
    ['2026-12-01', '2026-12-09'],
    ['2026-12-21', '2026-12-31'],
  ])
  const allDec = store.deleteRange('2026-12-01', '2026-12-31', { nowMs: 3 })
  assert.equal(allDec.removedFiles, 1)
  assert.equal(readdirSync(dir).includes('2026-12.json'), false)
  assert.equal(store.readMonth('2027-01').records.length, 1)
  assert.deepEqual(store.listMonths(), ['2027-01'])
  const jan = store.deleteRange('2027-01-01', '2027-01-31', { nowMs: 4 })
  assert.equal(jan.removedFiles, 1)
  assert.deepEqual(store.listMonths(), [])
  assert.throws(() => store.deleteRange('2026-12-31', '2026-12-01'), /invalid delete date range/)
})

function seed(store) {
  store.upsert(
    [
      rec('2026-12-01', 0, { R: 1 }),
      rec('2026-12-01', 1, { R: 2 }),
      rec('2026-12-15', null, { R: 5, Q: 10, source: 'platform-daily' }),
    ],
    { daily: [covDaily('2026-12-01', '2026-12-15')], hourly: [covHourly('2026-12-01', 0, 1)] },
    { nowMs: 10 },
  )
  store.upsert([rec('2027-01-02', 3)], { daily: [], hourly: [covHourly('2027-01-02', 3, 3)] }, { nowMs: 11 })
}

test('JSON and CSV backups round-trip records and coverage without credentials', (t) => {
  const a = tempStore(t)
  const b = tempStore(t)
  const c = tempStore(t)
  seed(a.store)
  const json = a.store.exportBackup('json', { nowMs: 1_800_000_000_000 })
  assert.equal(json.filename.endsWith('.json'), true)
  assert.equal(json.content.includes('token'), false)
  const parsed = JSON.parse(json.content)
  assert.equal(parsed.format, 'deepseek-usage-card-backup')
  assert.deepEqual(Object.keys(parsed.months).sort(), ['2026-12', '2027-01'])
  assert.equal(parsed.months['2026-12'].records.length, 3)
  assert.equal('token' in parsed, false)
  const jsonImport = b.store.importBackup('json', json.content, { mode: 'merge', nowMs: 20 })
  assert.equal(jsonImport.months, 2)
  assert.equal(jsonImport.recordsAdded, 4)
  assert.deepEqual(b.store.readMonth('2026-12').coverage, a.store.readMonth('2026-12').coverage)
  assert.deepEqual(
    b.store.readMonth('2026-12').records.map(({ pulledAt, ...rest }) => rest),
    a.store.readMonth('2026-12').records.map(({ pulledAt, ...rest }) => rest),
  )

  const csv = a.store.exportBackup('csv', { nowMs: 1_800_000_000_000 })
  assert.equal(csv.content.charCodeAt(0), 0xfeff)
  assert.equal(csv.content.includes('coverage_daily'), true)
  assert.equal(csv.content.includes('coverage_hourly'), true)
  const csvImport = c.store.importBackup('csv', csv.content, { mode: 'merge', nowMs: 21 })
  assert.equal(csvImport.months, 2)
  assert.deepEqual(c.store.readMonth('2027-01').coverage, a.store.readMonth('2027-01').coverage)
  const expected = a.store.readMonth('2026-12')
  const actual = c.store.readMonth('2026-12')
  assert.equal(actual.records.length, expected.records.length)
  assert.deepEqual(actual.records.map((r) => [r.date, r.hour, r.a, r.b, r.c, r.Q, r.R]), expected.records.map((r) => [r.date, r.hour, r.a, r.b, r.c, r.Q, r.R]))
  assert.deepEqual(actual.coverage.daily.map(({ fromDate, toDate }) => [fromDate, toDate]), [[ '2026-12-01', '2026-12-15' ]])
})

test('import merge keeps existing values while overwrite replaces matching keys', (t) => {
  const source = tempStore(t)
  const target = tempStore(t)
  source.store.upsert([rec('2026-12-01', 0, { R: 7 })], { daily: [], hourly: [covHourly('2026-12-01', 0, 0)] }, { nowMs: 1 })
  target.store.upsert([rec('2026-12-01', 0, { R: 1 })], { daily: [], hourly: [covHourly('2026-12-01', 0, 0)] }, { nowMs: 1 })
  const backup = source.store.exportBackup('json')
  const merge = target.store.importBackup('json', backup.content, { mode: 'merge', nowMs: 2 })
  assert.equal(merge.recordsUpdated, 0)
  assert.equal(target.store.readMonth('2026-12').records[0].R, 1)
  const overwrite = target.store.importBackup('json', backup.content, { mode: 'overwrite', nowMs: 3 })
  assert.equal(overwrite.recordsUpdated, 1)
  assert.equal(target.store.readMonth('2026-12').records[0].R, 7)
  target.store.importBackup('json', backup.content, { mode: 'overwrite', nowMs: 4 })
  assert.equal(target.store.readMonth('2026-12').records.length, 1, 'import must not duplicate keys')
})

test('month-specific export and validation errors are explicit', (t) => {
  const { store } = tempStore(t)
  seed(store)
  const dec = store.exportBackup('json', { month: '2026-12', nowMs: 1 })
  assert.deepEqual(Object.keys(JSON.parse(dec.content).months), ['2026-12'])
  assert.throws(() => store.exportBackup('xml'), /format must be json or csv/)
  assert.throws(() => store.exportBackup('json', { month: '2026-13' }), /month must be YYYY-MM/)
  assert.throws(() => store.importBackup('json', 'not json', { mode: 'merge' }), /有效的 JSON/)
  assert.throws(() => store.importBackup('json', JSON.stringify({ format: 'wrong' }), { mode: 'merge' }), /不是 deepseek-usage-card/)
  assert.throws(() => store.importBackup('json', store.exportBackup('json').content, { mode: 'bad' }), /mode must be/)
  assert.throws(() => store.importBackup('csv', 'type,month,pulledAt\nrecord,2026-12,1,extra\n', { mode: 'merge' }), /expected 3 columns/)
  assert.throws(() => normalizeRecord({ date: '2026-02-30', hour: 0 }), /invalid record date/)
  assert.throws(() => normalizeRecord({ date: '2026-12-01', hour: 24 }), /invalid hour/)
  assert.throws(() => normalizeRecord({ date: '2026-12-01', hour: 0, R: -1 }), /invalid numeric field R/)
  assert.throws(() => normalizeRecord({ date: '2026-12-01', hour: 0, currency: 'USD' }), /unsupported currency/)
})
