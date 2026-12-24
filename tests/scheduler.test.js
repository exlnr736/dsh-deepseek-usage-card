import test from 'node:test'
import assert from 'node:assert/strict'
import {
  cutoffFor,
  describeSchedule,
  dueTimesForDay,
  lastScheduledAt,
  nextScheduledAt,
  safeCutoffFor,
} from '../src/scheduler.js'
import { formatDateTime, msToParts } from '../src/time.js'

const at = (date, hhmm) => {
  const [h, m] = hhmm.split(':').map(Number)
  const [y, mo, d] = date.split('-').map(Number)
  return Date.UTC(y, mo - 1, d, h, m) - 480 * 60_000
}
const fmt = (ms) => formatDateTime(ms, 480)

test('anchor schedule starts at 01:00 and aligns every allowed interval', () => {
  const hours = (interval) => dueTimesForDay('2026-12-24', interval).map((ms) => msToParts(ms, 480).hour)
  assert.deepEqual(hours(1), Array.from({ length: 23 }, (_, i) => i + 1))
  assert.deepEqual(hours(2), [1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23])
  assert.deepEqual(hours(4), [1, 5, 9, 13, 17, 21])
  assert.deepEqual(hours(6), [1, 7, 13, 19])
  assert.deepEqual(hours(12), [1, 13])
  assert.deepEqual(hours(24), [1])
  assert.equal(describeSchedule(6), '01:00, 07:00, 13:00, 19:00')
  assert.deepEqual(hours(999), [1, 7, 13, 19], 'invalid interval falls back to 6h')
})

test('next scheduled instant is strictly after now', () => {
  assert.equal(fmt(nextScheduledAt(at('2026-12-24', '00:30'))), '2026-12-24 01:00')
  assert.equal(fmt(nextScheduledAt(at('2026-12-24', '01:00'))), '2026-12-24 07:00')
  assert.equal(fmt(nextScheduledAt(at('2026-12-24', '06:59'))), '2026-12-24 07:00')
  assert.equal(fmt(nextScheduledAt(at('2026-12-24', '19:00'))), '2026-12-25 01:00')
  assert.equal(fmt(nextScheduledAt(at('2026-12-24', '23:59'))), '2026-12-25 01:00')
  assert.equal(fmt(nextScheduledAt(at('2026-12-24', '12:00'), 12)), '2026-12-24 13:00')
  assert.equal(fmt(nextScheduledAt(at('2026-12-24', '13:00'), 12)), '2026-12-25 01:00')
  assert.equal(fmt(lastScheduledAt(at('2026-12-24', '18:03'))), '2026-12-24 13:00')
  assert.equal(fmt(lastScheduledAt(at('2026-12-24', '01:00'))), '2026-12-24 01:00')
})

test('fetch cutoff includes the in-progress hour; safe boundary lags one hour', () => {
  assert.equal(fmt(cutoffFor(at('2026-12-24', '01:00'))), '2026-12-24 02:00')
  assert.equal(fmt(cutoffFor(at('2026-12-24', '07:00'))), '2026-12-24 08:00')
  assert.equal(fmt(cutoffFor(at('2026-12-24', '13:00'))), '2026-12-24 14:00')
  assert.equal(fmt(cutoffFor(at('2026-12-24', '19:00'))), '2026-12-24 20:00')
  assert.equal(fmt(cutoffFor(at('2026-12-24', '18:03'))), '2026-12-24 19:00')
  assert.equal(fmt(cutoffFor(at('2026-12-24', '00:30'))), '2026-12-24 01:00')
  assert.equal(fmt(safeCutoffFor(at('2026-12-24', '01:00'))), '2026-12-24 00:00')
  assert.equal(fmt(safeCutoffFor(at('2026-12-24', '01:30'))), '2026-12-24 00:00')
  assert.equal(fmt(safeCutoffFor(at('2026-12-24', '02:00'))), '2026-12-24 01:00')
})

test('01:00 on the first of a month closes the previous month at midnight', () => {
  const cutoff = cutoffFor(at('2027-01-01', '01:00'))
  assert.equal(fmt(cutoff), '2027-01-01 02:00')
  assert.equal(msToParts(cutoff - 7_200_000 - 1, 480).date, '2026-12-31')
  assert.equal(msToParts(cutoff, 480).date, '2027-01-01')
})
