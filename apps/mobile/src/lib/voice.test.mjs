import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { levelOf, sentSeconds } from './voice.ts'

describe('voice', () => {
  it('keeps a bar between silent and full', () => {
    assert.equal(levelOf(undefined), 0)
    assert.equal(levelOf(-160), 0)
    assert.equal(levelOf(0), 1)
    assert.ok(levelOf(-27.5) > 0.4 && levelOf(-27.5) < 0.6)
  })

  it('never reports a recording past the limit, or shorter than a second', () => {
    assert.equal(sentSeconds(700, 300), 1)
    assert.equal(sentSeconds(61_400, 300), 61)
    assert.equal(sentSeconds(304_000, 300), 300)
  })
})
