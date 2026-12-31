/** Laying out what a trace holds for a phone (components/chat/TraceScreen.tsx). */

/** A piece of text short enough to be one row of a list. */
const CHUNK = 1500

/**
 * Long text in pieces, so that a list draws only those on screen: cut after a
 * line where it can be, inside one where a line is longer than a piece.
 */
export function chunkText(text: string, max = CHUNK): string[] {
  const out: string[] = []
  let from = 0
  while (text.length - from > max) {
    const newline = text.lastIndexOf('\n', from + max)
    if (newline >= from + max / 2) {
      // The break between two pieces is the line's own.
      out.push(text.slice(from, newline))
      from = newline + 1
      continue
    }
    let end = from + max
    // Not between the halves of a surrogate pair.
    if (/[\uD800-\uDBFF]/.test(text.charAt(end - 1))) end--
    out.push(text.slice(from, end))
    from = end
  }
  out.push(text.slice(from))
  return out
}

/** The start of a long text on one line. */
export const preview = (text: string) => text.slice(0, 300).replace(/\s+/g, ' ').trim()

export const seconds = (ms: number) => (ms / 1000).toFixed(2)

const two = (n: number) => String(n).padStart(2, '0')

/** The time of day, to the millisecond, in the phone's time. */
export function clock(iso: string): string {
  const d = new Date(iso)
  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, '0')}`
}

export function dateTime(iso: string): string {
  const d = new Date(iso)
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${clock(iso)}`
}
