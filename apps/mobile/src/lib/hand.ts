// Which hand holds the phone. No system tells an app, so it is read off the
// thumb that scrolls: it turns about its own root, at the lower corner of the
// hand's side, so its strokes lean and bow the way that arc does. A right
// thumb's stroke is a `(` leaning like a `/`; a left one's is the mirror image.
// A finger of the other hand draws a nearly straight line, which says nothing.
// Pure, and all of it stays on the phone.

export type Hand = 'left' | 'right'

/** A stroke, as x and y of its points in turn, in the order they came. */
export type Stroke = readonly number[]

/** Shorter than this, in dp, a stroke has no shape to speak of. */
const MIN_HEIGHT = 90
/** A lean (across per down) or bow (off the straight line, per length) this large is as clear as it gets; under the slack it is chance. */
const FULL_LEAN = 0.35
const LEAN_SLACK = 0.06
const FULL_BOW = 0.07
const BOW_SLACK = 0.012
/** No stroke says more than this, so one alone never decides. */
const MOST = 0.7
/** How much of what earlier strokes said is kept at each new one. */
const KEPT = 0.6
/** Sure enough to say so; and as sure as it gets, so a change of hands shows within a few strokes. */
const SURE = 1
const SUREST = 1.3

const within = (value: number, most: number) => Math.max(-most, Math.min(most, value))
/** `value` as a share of `full`, -1 to 1, with what is within `slack` as 0. */
const share = (value: number, slack: number, full: number) =>
  Math.abs(value) <= slack ? 0 : within((value - Math.sign(value) * slack) / (full - slack), 1)

/**
 * What one stroke says, from -0.7 (a left thumb) to 0.7 (a right one); 0 for
 * one that says nothing: too short, sideways, or straight. Where on the screen
 * it was only adds to a shape that speaks already, since a finger of the other
 * hand scrolls down the far side too.
 */
export function readStroke(stroke: Stroke, screenWidth: number): number {
  const count = Math.floor(stroke.length / 2)
  if (count < 4) return 0
  const x = (i: number) => stroke[i * 2]!
  const y = (i: number) => stroke[i * 2 + 1]!
  const across = x(count - 1) - x(0)
  const down = y(count - 1) - y(0)
  if (Math.abs(down) < MIN_HEIGHT || Math.abs(across) > Math.abs(down)) return 0

  // Its top to the right of its bottom, whichever way it was drawn.
  const lean = -across / down
  // The furthest it strays to a side from the straight line between its ends.
  let bow = 0
  let middle = 0
  for (let i = 0; i < count; i++) {
    const off = x(i) - (x(0) + (across * (y(i) - y(0))) / down)
    if (Math.abs(off) > Math.abs(bow)) bow = off
    middle += x(i) / count
  }
  const shape = 0.5 * share(lean, LEAN_SLACK, FULL_LEAN) - 0.5 * share(bow / Math.hypot(across, down), BOW_SLACK, FULL_BOW)
  if (shape === 0) return 0
  const place = within((middle / screenWidth - 0.5) / 0.3, 1)
  return within(shape + 0.2 * place, MOST)
}

/** What the strokes so far come to, `said` being the new one's; past ±1 it is sure. */
export const weigh = (belief: number, said: number): number => (said === 0 ? belief : within(belief * KEPT + said, SUREST))

/** The hand, once sure; until then the one it was. */
export const handOf = (belief: number, before: Hand | null): Hand | null => (belief >= SURE ? 'right' : belief <= -SURE ? 'left' : before)
