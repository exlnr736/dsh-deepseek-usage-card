import test from 'node:test'
import assert from 'node:assert/strict'
import { inject, API_PATH } from '../src/index.js'

test('host plugin waits for webServer before applying', () => {
  assert.deepEqual(Array.from(inject), ['webServer'])
  assert.equal(API_PATH, '/dsh-usage-card/api')
})
