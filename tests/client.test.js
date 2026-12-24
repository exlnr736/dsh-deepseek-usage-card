import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

function loadClient() {
  let definition = null
  const warnings = []
  const context = {
    window: { __ModuleLoader__: { load(value) { definition = value } } },
    console: { warn: (m) => warnings.push(String(m)), error: (m) => warnings.push(String(m)) },
    Symbol,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  }
  vm.runInNewContext(readFileSync(new URL('../src/client.js', import.meta.url), 'utf8'), context, { filename: 'client.js' })
  assert.ok(definition, 'client must register with window.__ModuleLoader__')
  assert.equal(definition.id, 'dsh-deepseek-usage-card')
  const exports = definition.factory((name) => {
    if (name === 'react') return { createElement: () => null, Fragment: Symbol('fragment'), useState: (v) => [v, () => {}], useEffect: () => {}, useRef: (v) => ({ current: v }) }
    if (name === 'react-dom') return { createPortal: (node) => node }
    throw new Error('unexpected require: ' + name)
  })
  return { exports, warnings }
}

test('client bundle loads via the ModuleLoader format and exposes apply/inject', () => {
  const { exports, warnings } = loadClient()
  assert.equal(typeof exports.apply, 'function')
  assert.deepEqual(Array.from(exports.inject), ['slots'])
  assert.equal(warnings.length, 0)
})

test('client registers into shell.overlay when the slot service is available', () => {
  const { exports } = loadClient()
  const registered = []
  const injected = []
  exports.apply({
    slots: {
      inject(name, cb) { injected.push(name); cb() },
      register(registration, component) { registered.push({ registration, component }) },
    },
  })
  assert.deepEqual(injected, ['shell.overlay'])
  assert.equal(registered.length, 1)
  assert.equal(registered[0].registration.name, 'shell.overlay')
  assert.equal(registered[0].registration.id, 'deepseek-usage-card')
  assert.equal(typeof registered[0].component, 'function')
})

test('client degrades cleanly when the slots service or slot is missing', () => {
  const { exports, warnings } = loadClient()
  exports.apply({})
  assert.equal(warnings.some((w) => /slots service unavailable/.test(w)), true)
  const second = loadClient()
  second.exports.apply({ slots: { inject(name, cb) { if (name === 'shell.overlay') cb() }, register() { throw new Error('no such slot') } } })
  assert.equal(second.warnings.some((w) => /overlay registration failed/.test(w)), true)
})

test('top-bar cache-hit-rate tones follow the <90 red / 90-<95 orange / >=95 green thresholds', () => {
  const { exports } = loadClient()
  assert.equal(exports.hitTone(89.99), 'red')
  assert.equal(exports.hitTone(90), 'orange')
  assert.equal(exports.hitTone(94.99), 'orange')
  assert.equal(exports.hitTone(95), 'green')
  assert.equal(exports.hitTone(100), 'green')
  assert.equal(exports.hitTone(null), 'neutral')
  assert.equal(exports.hitTone(undefined), 'neutral')
})

test('top-bar budget tone: green within budget, orange up to 50% over, red above 50% over', () => {
  const { exports } = loadClient()
  assert.equal(exports.budgetTone(5, 7, true, true), 'green')
  assert.equal(exports.budgetTone(7, 7, true, true), 'green')
  assert.equal(exports.budgetTone(7.01, 7, true, true), 'orange')
  assert.equal(exports.budgetTone(10.5, 7, true, true), 'orange')
  assert.equal(exports.budgetTone(10.51, 7, true, true), 'red')
  assert.equal(exports.budgetTone(24.75, 7, true, true), 'red')
  assert.equal(exports.budgetTone(24.75, 7, false, true), 'green', 'disabled budget is not a warning')
  assert.equal(exports.budgetTone(24.75, null, true, true), 'green', 'no budget is not a warning')
  assert.equal(exports.budgetTone(null, 7, true, false), 'neutral')
  assert.equal(exports.budgetTone(0, 7, true, false), 'neutral')
})

test('top-bar week cost tone follows the weekly fee alert level', () => {
  const { exports } = loadClient()
  assert.equal(exports.weekCostTone([{ level: 'error', text: '本周消费较上周明显上升（+100%）：¥10，上周 ¥5' }], true), 'red')
  assert.equal(exports.weekCostTone([{ level: 'warn', text: '本周消费较上周上升（+25%）：¥10，上周 ¥8' }], true), 'orange')
  assert.equal(exports.weekCostTone([{ level: 'good', text: '本周消费较上周下降（-25%）：¥8，上周 ¥10' }], true), 'green')
  assert.equal(exports.weekCostTone([], true), 'green')
  assert.equal(exports.weekCostTone([], false), 'neutral')
  const monthlyOver = [{ level: 'error', text: '本月消费 ¥68.09 已超过月预算 ¥50.00。' }]
  assert.equal(exports.weekCostTone([{ level: 'good', text: '本周消费较上周下降（-25%）：¥8，上周 ¥10' }], true, monthlyOver), 'red')
  assert.equal(exports.weekCostTone([], true, [{ level: 'error', text: '今日消费 ¥10 已超过日预算 ¥5。' }]), 'green')
})

test('weekly hit rate is shown only for orange/red warnings', () => {
  const { exports } = loadClient()
  assert.equal(exports.showWeekHit('red'), true)
  assert.equal(exports.showWeekHit('orange'), true)
  assert.equal(exports.showWeekHit('green'), false)
  assert.equal(exports.showWeekHit('neutral'), false)
})

test('chart range follows min/max padding, hit-rate 100% cap, and peak/valley preset cap', () => {
  const { exports } = loadClient()
  const near = (a, b) => Math.abs(a - b) < 1e-9
  const cases = [
    [[100, 200], 'cost', 2000, 90, 220],
    [[0], 'cost', 2000, 0, 1],
    [[90, 98.5], 'hitRate', 2000, 81, 100],
    [[0, 50, 120], 'hitRate', 2000, 0, 100],
    [[100, 1500, 5000], 'peakValley', 2000, 90, 2000],
    [[100, 1500], 'peakValley', 2000, 90, 1650],
    [[500], 'peakValley', 2000, 450, 550],
  ]
  for (const [values, metric, cap, lo, hi] of cases) {
    const range = exports.chartRange(values, metric, cap)
    assert.ok(range && near(range.lo, lo) && near(range.hi, hi), `${metric} ${JSON.stringify(values)} → ${JSON.stringify(range)}`)
  }
  assert.equal(exports.chartRange([], 'cost', 2000), null)
})
