// The writing block's formatting bar: changes to Markdown source at the
// selection. Each takes the text and the selection and gives both back, the
// selection left on the same words.

export interface Edit {
  text: string
  start: number
  end: number
}

export type Block = 'h1' | 'h2' | 'h3' | 'bullet' | 'ordered' | 'quote'

/** What opens a line: quote marks, indent, then a heading or a list marker. */
const PREFIX = /^((?:[ \t]{0,3}>[ \t]?)*)([ \t]*)(#{1,6}[ \t]+|[-*+][ \t]+(?:\[[ xX]\][ \t]+)?|\d{1,9}[.)][ \t]+)?/

function parts(line: string) {
  const [all, quote = '', indent = '', marker = ''] = PREFIX.exec(line)!
  return { quote, indent, marker, length: all.length }
}

const kindOf = (marker: string): Block | 'other' | null => {
  if (!marker) return null
  if (marker.startsWith('#')) {
    const level = marker.trim().length
    return level <= 3 ? (`h${level}` as Block) : 'other'
  }
  return /^\d/.test(marker) ? 'ordered' : 'bullet'
}

/** The whole lines the selection touches; one that ends at a line's start leaves that line out. */
function lineSpan({ text, start, end }: Edit): [number, number] {
  const from = start === 0 ? 0 : text.lastIndexOf('\n', start - 1) + 1
  const last = end > start && text[end - 1] === '\n' ? end - 1 : end
  const next = text.indexOf('\n', last)
  return [from, next === -1 ? text.length : next]
}

/** Rewrites what opens each selected line, and keeps the selection on its words. */
function eachLine(edit: Edit, change: (line: string, index: number) => { line: string; prefix: number; was: number }): Edit {
  const [from, to] = lineSpan(edit)
  let old = from
  let now = from
  let start = edit.start
  let end = edit.end
  const caret = edit.start === edit.end
  const lines = edit.text.slice(from, to).split('\n').map((line, index) => {
    const next = change(line, index)
    const map = (at: number) => {
      const column = at - old
      // A selection from the line's start takes the new prefix in; a caret stays behind it.
      if (!caret && column === 0) return now
      return now + (column <= next.was ? next.prefix : column - next.was + next.prefix)
    }
    if (edit.start >= old && edit.start <= old + line.length) start = map(edit.start)
    if (edit.end >= old && edit.end <= old + line.length) end = map(edit.end)
    old += line.length + 1
    now += next.line.length + 1
    return next.line
  })
  const block = lines.join('\n')
  // Past the last line: the newline a selection ended on.
  if (edit.end > to) end = edit.end + block.length - (to - from)
  return { text: edit.text.slice(0, from) + block + edit.text.slice(to), start, end }
}

/**
 * Turns the selected lines into headings, list items or a quote; where every
 * one already is, back into plain lines. One kind of heading or list replaces
 * another; a quote goes around whatever the line is.
 */
export function toggleBlock(edit: Edit, block: Block): Edit {
  const [from, to] = lineSpan(edit)
  const lines = edit.text.slice(from, to).split('\n')
  const single = lines.length === 1
  if (block === 'quote') {
    const all = lines.every((line) => parts(line).quote !== '')
    return eachLine(edit, (line) => {
      const { quote } = parts(line)
      const next = all ? quote.replace(/^[ \t]{0,3}>[ \t]?/, '') : line === '' && !single ? '>' : `> ${quote}`
      return { line: next + line.slice(quote.length), was: quote.length, prefix: next.length }
    })
  }
  const written = lines.filter((line) => line.trim() !== '')
  const all = written.length > 0 && written.every((line) => kindOf(parts(line).marker) === block)
  // Numbers run on within a level of indent and start again under a new item.
  const counts: number[] = []
  return eachLine(edit, (line) => {
    const { quote, indent, marker, length } = parts(line)
    if (line.trim() === '' && !single) return { line, was: length, prefix: length }
    let next = ''
    if (!all) {
      if (block === 'ordered') {
        const depth = indent.length
        counts.length = depth + 1
        counts[depth] = (counts[depth] ?? 0) + 1
        next = `${counts[depth]}. `
      } else if (block === 'bullet') next = kindOf(marker) === 'bullet' ? marker : '- '
      else next = `${'#'.repeat(Number(block[1]))} `
    }
    // A heading does not stand indented.
    const pad = block.startsWith('h') && !all ? '' : indent
    const prefix = quote + pad + next
    return { line: prefix + line.slice(length), was: length, prefix: prefix.length }
  })
}

/** How many of `mark`'s character stand before `at` (back) or from it on. */
function run(text: string, at: number, step: 1 | -1, limit: number): number {
  let count = 0
  for (let i = step === 1 ? at : at - 1; (step === 1 ? i < limit : i >= limit) && text[i] === '*'; i += step) count++
  return count
}

/** The words of one selected line, its marks and the space around them left outside. */
function segment(text: string, from: number, to: number) {
  let a = from
  let b = to
  while (a < b && /[\s*]/.test(text[a]!)) a++
  while (b > a && /[\s*]/.test(text[b - 1]!)) b--
  if (a === b) return null
  const lineStart = text.lastIndexOf('\n', a - 1) + 1
  const lineEnd = text.indexOf('\n', b) === -1 ? text.length : text.indexOf('\n', b)
  const content = lineStart + parts(text.slice(lineStart, lineEnd)).length
  const stars = Math.min(run(text, a, -1, content), run(text, b, 1, lineEnd))
  return { a, b, stars }
}

/** Whether a run of stars around words holds this mark: `**` is bold, an odd one italic. */
const holds = (stars: number, mark: '*' | '**') => (mark === '**' ? stars >= 2 : stars % 2 === 1)

const WORD = /[\p{L}\p{N}_]/u
/** Chinese and Japanese have no spaces between words: there a caret marks no "word". */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u

/**
 * Bold or italic. A selection is wrapped, or unwrapped where all of it already
 * is - line by line, since emphasis does not cross them. A caret in a word
 * takes the word; elsewhere it gets an empty pair to type into, and an empty
 * pair around it is taken away again.
 */
export function toggleInline(edit: Edit, mark: '*' | '**'): Edit {
  const { text, start, end } = edit
  const size = mark.length
  if (start === end) {
    const before = run(text, start, -1, 0)
    const after = run(text, start, 1, text.length)
    if (before > 0 && before === after && holds(before, mark)) {
      return { text: text.slice(0, start - size) + text.slice(start + size), start: start - size, end: start - size }
    }
    let a = start
    let b = start
    const word = (at: number) => WORD.test(text[at] ?? '') && !UNSPACED.test(text[at] ?? '')
    while (word(a - 1)) a--
    while (word(b)) b++
    if (a < start && b >= start) {
      const next = toggleInline({ text, start: a, end: b }, mark)
      const caret = next.start + (start - a)
      return { text: next.text, start: caret, end: caret }
    }
    return { text: text.slice(0, start) + mark + mark + text.slice(start), start: start + size, end: start + size }
  }

  const segments: { a: number; b: number; stars: number }[] = []
  let from = start
  for (const line of text.slice(start, end).split('\n')) {
    const to = from + line.length
    const lineStart = text.lastIndexOf('\n', from - 1) + 1
    const content = lineStart + parts(text.slice(lineStart, to)).length
    const found = segment(text, Math.max(from, Math.min(content, to)), to)
    if (found) segments.push(found)
    from = to + 1
  }
  if (segments.length === 0) return edit
  const off = segments.every((s) => holds(s.stars, mark))
  const todo = off ? segments : segments.filter((s) => !holds(s.stars, mark))

  let out = text
  // From the last, so the places before stay where they were.
  for (const { a, b } of [...todo].reverse()) {
    out = off ? out.slice(0, a - size) + out.slice(a, b) + out.slice(b + size) : out.slice(0, a) + mark + out.slice(a, b) + mark + out.slice(b)
  }
  const sign = off ? -1 : 1
  const shift = (s: { a: number }) => todo.filter((t) => t.a < s.a).length * 2 * size * sign + (todo.some((t) => t.a === s.a) ? size * sign : 0)
  const first = segments[0]!
  const last = segments.at(-1)!
  return { text: out, start: first.a + shift(first), end: last.b + shift(last) }
}

const LINK = /\[([^\]\n]*)\]\(([^)\s]*)\)/g
const URL_LIKE = /^(https?:\/\/|www\.|mailto:)\S+$/i

/**
 * A link around the selection, the caret where the other half is to be typed:
 * the address for selected words, the words for a selected address. Inside a
 * link already, only its words are left.
 */
export function toggleLink(edit: Edit): Edit {
  const { text, start, end } = edit
  for (const match of text.matchAll(LINK)) {
    const from = match.index
    const to = from + match[0].length
    // Not a picture, and not a caret merely beside it.
    const inside = start === end ? start > from && start < to : start >= from && end <= to
    if (inside && text[from - 1] !== '!') {
      const words = match[1] || match[2]!
      return { text: text.slice(0, from) + words + text.slice(to), start: from, end: from + words.length }
    }
  }
  const selected = text.slice(start, end)
  if (selected.includes('\n')) return edit
  const words = selected.trim()
  const from = start + (selected.length - selected.trimStart().length)
  const at = words ? from : start
  const to = at + words.length
  const address = URL_LIKE.test(words)
  const made = address ? `[](${words})` : `[${words}]()`
  const caret = at + (address || !words ? 1 : words.length + 3)
  return { text: text.slice(0, at) + made + text.slice(words ? to : end), start: caret, end: caret }
}
