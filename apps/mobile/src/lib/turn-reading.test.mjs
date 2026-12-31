import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { readingKey, stepToward } from './turn-reading.ts'

// Newest first, as the inverted list has them.
const rows = [
  { key: 'a3', kind: 'turn', turn: { kind: 'assistant' } },
  { key: 'q3', kind: 'turn', turn: { kind: 'user' } },
  { key: 'a2', kind: 'turn', turn: { kind: 'assistant' } },
  { key: 'gap', kind: 'divider' },
  { key: 'q2', kind: 'turn', turn: { kind: 'user' } },
  { key: 'a1', kind: 'turn', turn: { kind: 'assistant' } },
  { key: 'q1', kind: 'turn', turn: { kind: 'user' } },
]

describe('readingKey', () => {
  it('is the question above the row the line crosses, drawn or not', () => {
    assert.equal(readingKey(rows, new Map([['a2', -900], ['q3', 500]]), 200, false), 'q2')
  })
  it('is the newest at the end', () => {
    assert.equal(readingKey(rows, new Map([['q1', 100]]), 200, true), 'q3')
  })
  it('is the oldest when the start of the conversation is below the line', () => {
    assert.equal(readingKey(rows, new Map([['q1', 300], ['a1', 420]]), 200, false), 'q1')
  })
  it('is nothing with no rows', () => {
    assert.equal(readingKey([], new Map(), 200, false), null)
  })
})

describe('stepToward', () => {
  it('scrolls a drawn row by what it is off', () => {
    assert.deepEqual(stepToward(rows, 1, new Map([['q3', 400]]), 100, 1000), { offset: 700, off: -300 })
  })
  it('never goes below the end', () => {
    assert.equal(stepToward(rows, 1, new Map([['q3', 400]]), 100, 50).offset, 0)
  })
  it('estimates a row further back from those drawn', () => {
    // 200 px a row: q1 is four rows above the last drawn one.
    const tops = new Map([['a3', 500], ['q3', 300], ['a2', 100]])
    assert.deepEqual(stepToward(rows, 6, tops, 100, 0), { offset: 800, off: null })
  })
  it('estimates a row nearer the end', () => {
    const tops = new Map([['q2', 100], ['a1', 300]])
    assert.deepEqual(stepToward(rows, 1, tops, 100, 2000), { offset: 1400, off: null })
  })
  it('stays put with nothing drawn', () => {
    assert.deepEqual(stepToward(rows, 6, new Map(), 100, 30), { offset: 30, off: null })
  })
})
