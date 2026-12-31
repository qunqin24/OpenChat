/**
 * Where the reader is in the transcript, and the way to a question in it
 * (hooks/turn-navigation.ts). Rows are the transcript's, newest first as the
 * inverted list has them; `tops` holds where on the screen the drawn ones
 * start. A row further back is a higher index, stands higher up, and is
 * reached with a larger scroll offset.
 */
export interface ReadingRow {
  key: string
  kind: string
  turn?: { kind: string }
}

const isQuestion = (row: ReadingRow | undefined) => row?.kind === 'turn' && row.turn?.kind === 'user'

/**
 * The question being read: that of the row the reading line `line` crosses, or
 * the newest at the end of the transcript. Found by walking back from that row,
 * so it need not be drawn itself: an answer may be many screens long.
 */
export function readingKey(rows: readonly ReadingRow[], tops: ReadonlyMap<string, number>, line: number, atEnd: boolean): string | null {
  let at = 0
  if (!atEnd) {
    let best = -Infinity
    let highest = -1
    rows.forEach((row, i) => {
      const top = tops.get(row.key)
      if (top === undefined) return
      highest = i
      if (top <= line && top > best) {
        best = top
        at = i
      }
    })
    // Nothing has passed the line: the start of the conversation is on screen.
    if (best === -Infinity) at = highest
  }
  if (at < 0) return null
  for (let i = at; i < rows.length; i++) if (isQuestion(rows[i])) return rows[i]!.key
  // Older than every question: the oldest there is.
  for (let i = at - 1; i >= 0; i--) if (isQuestion(rows[i])) return rows[i]!.key
  return null
}

/** A row's height, roughly, where too few are drawn to tell. */
const GUESSED_ROW = 300

/**
 * The next scroll toward row `index`, to start at `target` on the screen.
 * Drawn, it is measured and `off` says how far it still is. Not drawn, the
 * place is estimated from the drawn row nearest to it: the list draws what is
 * there, and the step after comes closer.
 */
export function stepToward(
  rows: readonly ReadingRow[],
  index: number,
  tops: ReadonlyMap<string, number>,
  target: number,
  offset: number,
): { offset: number; off: number | null } {
  const top = tops.get(rows[index]?.key ?? '')
  if (top !== undefined) return { offset: Math.max(0, offset + target - top), off: target - top }
  const drawn: { i: number; top: number }[] = []
  rows.forEach((row, i) => {
    const at = tops.get(row.key)
    if (at !== undefined) drawn.push({ i, top: at })
  })
  const first = drawn[0]
  const last = drawn.at(-1)
  if (!first || !last) return { offset, off: null }
  const height = last.i > first.i ? Math.abs(first.top - last.top) / (last.i - first.i) : GUESSED_ROW
  const near = index > last.i ? last : first
  const estimate = near.top - (index - near.i) * height
  return { offset: Math.max(0, offset + target - estimate), off: null }
}
