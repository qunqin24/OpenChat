import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { chunkText, preview, seconds } from './trace-text.ts'

describe('chunkText', () => {
  it('keeps a short text whole', () => {
    assert.deepEqual(chunkText('a\nb', 10), ['a\nb'])
  })
  it('cuts after a line, which the break between pieces stands for', () => {
    assert.deepEqual(chunkText('aaaaaa\nbbbbbb', 10), ['aaaaaa', 'bbbbbb'])
  })
  it('cuts inside a line longer than a piece, losing nothing', () => {
    const text = 'x'.repeat(25)
    assert.equal(chunkText(text, 10).join(''), text)
    assert.ok(chunkText(text, 10).every((piece) => piece.length <= 10))
  })
  it('never splits a surrogate pair', () => {
    assert.deepEqual(chunkText('abc😀def', 4), ['abc', '😀de', 'f'])
  })
})

describe('figures', () => {
  it('puts a preview on one line', () => {
    assert.equal(preview('  a\n\n b  '), 'a b')
  })
  it('writes milliseconds as seconds', () => {
    assert.equal(seconds(1234), '1.23')
  })
})
