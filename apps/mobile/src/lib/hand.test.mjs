import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { handOf, readStroke, weigh } from './hand.ts'

const WIDTH = 412

/** A thumb's stroke: a turn about its root, from one angle to another (degrees up from level). */
function thumb(hand, from, to, { reach = 300, jitter = 0 } = {}) {
  const side = hand === 'right' ? 1 : -1
  const root = { x: hand === 'right' ? WIDTH - 10 : 10, y: 800 }
  const out = []
  for (let i = 0; i <= 14; i++) {
    const at = ((from + ((to - from) * i) / 14) * Math.PI) / 180
    const shake = jitter * Math.sin(i * 2.4)
    out.push(root.x - side * reach * Math.cos(at) + shake, root.y - reach * Math.sin(at))
  }
  return out
}
const line = (x0, y0, x1, y1) => Array.from({ length: 15 }, (_, i) => [x0 + ((x1 - x0) * i) / 14, y0 + ((y1 - y0) * i) / 14]).flat()
const after = (strokes, belief = 0, hand = null) => {
  for (const stroke of strokes) {
    belief = weigh(belief, readStroke(stroke, WIDTH))
    hand = handOf(belief, hand)
  }
  return { belief, hand }
}

describe('which hand holds the phone', () => {
  it('reads a thumb the same whichever way it scrolls', () => {
    for (const [from, to] of [[10, 45], [45, 10], [20, 60], [60, 20]]) {
      assert.ok(readStroke(thumb('right', from, to), WIDTH) > 0.4, `right ${from}-${to}`)
      assert.ok(readStroke(thumb('left', from, to), WIDTH) < -0.4, `left ${from}-${to}`)
    }
  })
  it('is not put off by a shaky one', () => {
    assert.ok(readStroke(thumb('right', 15, 50, { jitter: 3 }), WIDTH) > 0.4)
  })
  it('takes nothing from a straight, short or sideways stroke', () => {
    assert.equal(readStroke(line(340, 700, 344, 400), WIDTH), 0)
    assert.equal(readStroke(line(300, 700, 330, 640), WIDTH), 0)
    assert.equal(readStroke(line(350, 600, 60, 480), WIDTH), 0)
    assert.equal(readStroke([], WIDTH), 0)
  })
  it('needs more than one stroke, then says', () => {
    assert.equal(after([thumb('right', 15, 50)]).hand, null)
    assert.equal(after([thumb('right', 15, 50), thumb('right', 15, 50)]).hand, 'right')
    assert.equal(after([thumb('left', 15, 50), thumb('left', 50, 15)]).hand, 'left')
  })
  it('stays put through one odd stroke, and follows a change of hands within three', () => {
    const right = after(Array(8).fill(thumb('right', 15, 50)))
    const left = thumb('left', 15, 50)
    assert.equal(after([left], right.belief, right.hand).hand, 'right')
    assert.equal(after([left, left, left], right.belief, right.hand).hand, 'left')
  })
  it('stays where it is while a finger of the other hand scrolls', () => {
    const right = after([thumb('right', 15, 50), thumb('right', 15, 50)])
    assert.equal(after(Array(20).fill(line(80, 700, 84, 350)), right.belief, right.hand).hand, 'right')
  })
})
