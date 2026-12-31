import { genuiCatalog } from '@openchat/api-client'

/**
 * The compiler for answers written as Markdown with JSX and JavaScript in it:
 *
 *     Move the slider to see the total.
 *
 *     <script>
 *     const [cups, setCups] = useState(2)
 *     </script>
 *
 *     <Slider label="Cups" value={cups} onChange={setCups} max={10} />
 *     <Text>That is **{cups * 95} mg** of caffeine.</Text>
 *
 * It cuts an answer into pieces, in order: prose, which stays Markdown;
 * scripts; and elements, turned into plain JavaScript (`$h("Text", {...},
 * [...])`) for the runtime (runtime.ts) to evaluate. Older answers wrote their
 * interface in an `openchat-ui` fence (parse.ts); those are pieces of their own.
 *
 * Built for streaming: an answer is compiled again every time it grows. An
 * element is drawable as soon as its opening tag is written - whatever is
 * still open at the end is closed for it - and a tag, an expression or a
 * script that has only half arrived is left out until the rest does.
 */
export type Piece =
  | { kind: 'markdown'; text: string }
  /** A block in the older declaration language. */
  | { kind: 'ui'; source: string; complete: boolean }
  | { kind: 'script'; code: string }
  /** `code` is null while the opening tag is still being written. */
  | { kind: 'element'; code: string | null; source: string; complete: boolean }

const components = new Map(genuiCatalog.components.map((c) => [c.name, c]))

/** Components that may stand on their own in an answer; the rest (svg's shapes) only inside another. */
const standalone = new Set(genuiCatalog.components.filter((c) => !c.hidden).map((c) => c.name))

/** Bounds against a runaway or hostile answer. */
const MAX_SOURCE = 400_000
const MAX_DEPTH = 40

const FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*([^\n]*)$/
const SCRIPT_OPEN = /^ {0,3}<script(?:\s[^>\n]*)?>/
const TAG_OPEN = /^ {0,3}<([A-Za-z][\w.]*)(?=[\s/>]|$)/
const DECLARED = /(?:\bfunction|\bconst|\blet|\bvar)\s+([A-Z]\w*)/g

/** Whether an answer may hold anything but Markdown; most hold nothing else. */
const HINT = /^ {0,3}(?:<[A-Za-z>]|<$|(?:`{3,}|~{3,})[ \t]*openchat-ui)/m

export function compileAnswer(text: string, streaming: boolean): Piece[] {
  if (!HINT.test(text)) return text.trim() === '' ? [] : [{ kind: 'markdown', text }]
  return new AnswerCompiler(text.slice(0, MAX_SOURCE), streaming).run()
}

class AnswerCompiler {
  private pieces: Piece[] = []
  private declared = new Set<string>()
  /** Whether a script came before: only then does a brace at the start of a line hold JavaScript. */
  private scripted = false
  private at = 0
  /** Where the prose not yet handed over begins. */
  private prose = 0

  constructor(
    private text: string,
    private streaming: boolean,
  ) {}

  run(): Piece[] {
    while (this.at < this.text.length) {
      if (!this.block()) this.at = this.lineEnd(this.at) + 1
    }
    this.flush(this.text.length)
    return this.pieces
  }

  /** Takes what is not prose at the start of a line; false when it is prose. */
  private block(): boolean {
    const end = this.lineEnd(this.at)
    const line = this.text.slice(this.at, end)

    const fence = FENCE.exec(line)
    if (fence) return this.fence(fence[1]!, fence[2]!.trim(), end)

    if (SCRIPT_OPEN.test(line)) return this.script()

    const tag = TAG_OPEN.exec(line)
    if (tag && this.begins(tag[1]!, end)) return this.element()

    if (this.scripted && /^ {0,3}\{/.test(line)) return this.expression()

    // The start of a tag that is still being written ("<Car"): held back, so
    // it does not flash by as text.
    if (this.streaming && end === this.text.length) {
      const partial = /^ {0,3}<([A-Za-z]*)$/.exec(line)
      if (partial && this.mayBegin(partial[1]!)) {
        this.flush(this.at)
        this.prose = this.at = this.text.length
        return true
      }
    }
    return false
  }

  private begins(name: string, lineEnd: number) {
    if (!standalone.has(name) && !this.declared.has(name)) return false
    // "<Step" at the very end may yet become "<Steps".
    return !(this.streaming && lineEnd === this.text.length && this.text.endsWith(`<${name}`))
  }

  private mayBegin(prefix: string) {
    if ('script'.startsWith(prefix)) return true
    for (const names of [standalone, this.declared]) for (const name of names) if (name.startsWith(prefix)) return true
    return false
  }

  private fence(marker: string, info: string, lineEnd: number): boolean {
    const close = new RegExp(`^ {0,3}${marker[0]}{${marker.length},}[ \\t]*$`, 'm')
    const bodyStart = Math.min(lineEnd + 1, this.text.length)
    const rest = this.text.slice(bodyStart)
    const found = close.exec(rest)
    const bodyEnd = found ? bodyStart + found.index : this.text.length
    const after = found ? bodyEnd + found[0].length : this.text.length

    if (info !== 'openchat-ui') {
      // Any other fence is a code sample: whatever is in it is text.
      this.at = after
      return true
    }
    this.flush(this.at)
    const body = this.text.slice(bodyStart, bodyEnd)
    if (/^\s*</.test(body)) {
      // The new language inside the old fence, as a model that sees both in a
      // conversation may write it.
      const inner = new AnswerCompiler(body, this.streaming && !found)
      inner.declared = this.declared
      inner.scripted = this.scripted
      this.pieces.push(...inner.run())
    } else if (body.trim() !== '' || (!found && this.streaming)) {
      // An empty block is dropped: models sometimes open one and close it at
      // once. One still being written stays, for its placeholder.
      this.pieces.push({ kind: 'ui', source: body, complete: found !== null || !this.streaming })
    }
    this.prose = this.at = after
    return true
  }

  private script(): boolean {
    this.flush(this.at)
    const bodyStart = this.text.indexOf('>', this.at) + 1
    const close = this.text.indexOf('</script>', bodyStart)
    const body = this.text.slice(bodyStart, close < 0 ? this.text.length : close)
    if (close >= 0 || !this.streaming) {
      this.scripted = true
      for (const match of body.matchAll(DECLARED)) this.declared.add(match[1]!)
      const code = new Scanner(body, 0, false).script()
      if (code !== null) this.pieces.push({ kind: 'script', code })
    }
    this.prose = this.at = close < 0 ? this.text.length : close + '</script>'.length
    return true
  }

  /** `{done && <Stat ... />}` on a line of its own, as it would stand in JSX. */
  private expression(): boolean {
    const start = this.text.indexOf('{', this.at)
    const scanner = new Scanner(this.text, start, this.streaming)
    const code = scanner.braces()
    if (code === null) {
      if (!this.streaming) return false
      this.flush(this.at)
      this.prose = this.at = this.text.length
      return true
    }
    this.flush(this.at)
    if (code.trim() !== '') this.pieces.push({ kind: 'element', code: `(${code})`, source: this.text.slice(start, scanner.at), complete: true })
    this.prose = this.at = scanner.at
    return true
  }

  private element(): boolean {
    const start = this.text.indexOf('<', this.at)
    const scanner = new Scanner(this.text, start, this.streaming)
    const { code, closed } = scanner.element([])
    if (code === null) {
      // A tag that never ends is only text; one still being written takes
      // what there is of it.
      if (!this.streaming) return false
      scanner.at = this.text.length
    }
    this.flush(this.at)
    this.pieces.push({
      kind: 'element',
      code,
      source: this.text.slice(start, scanner.at),
      complete: closed || !this.streaming,
    })
    this.prose = this.at = scanner.at
    return true
  }

  private flush(end: number) {
    const text = this.text.slice(this.prose, end)
    if (text.trim() !== '') this.pieces.push({ kind: 'markdown', text })
    this.prose = end
  }

  private lineEnd(from: number) {
    const end = this.text.indexOf('\n', from)
    return end < 0 ? this.text.length : end
  }
}

interface Element {
  /** null when the source ends inside the opening tag. */
  code: string | null
  /** Whether its closing tag was there, rather than supplied. */
  closed: boolean
}

/** Reads elements and the JavaScript in them, writing plain JavaScript. */
class Scanner {
  constructor(
    private src: string,
    public at: number,
    private streaming: boolean,
  ) {}

  /** A script's body, its JSX turned to calls; null when it does not end well. */
  script(): string | null {
    const body = this.js(null)
    // A module's import and export lines mean nothing here; the names a model
    // would import (useState) are there already.
    return body === null ? null : body.replace(/^[ \t]*import\b[^\n]*$/gm, '').replace(/^([ \t]*)export\s+(?:default\s+)?/gm, '$1')
  }

  /** The element at `<`. `open` holds the names it is inside, innermost last. */
  element(open: string[]): Element {
    this.at++
    const name = this.match(/[A-Za-z][\w.]*/y) ?? ''
    const attributes: string[] = []
    let end = ''
    while (end === '') {
      this.match(/\s+/y)
      const ch = this.src[this.at]
      if (ch === undefined) return { code: null, closed: false }
      if (ch === '>') {
        this.at++
        end = '>'
      } else if (ch === '/') {
        this.at++
        if (this.src[this.at] === '>') {
          this.at++
          end = '/>'
        } else if (this.at >= this.src.length) return { code: null, closed: false }
      } else if (ch === '{') {
        const code = this.braces()
        if (code === null) return { code: null, closed: false }
        if (code.trim().startsWith('...')) attributes.push(`...(${code.trim().slice(3)})`)
      } else {
        const attribute = this.attribute()
        if (attribute === null) return { code: null, closed: false }
        if (attribute !== '') attributes.push(attribute)
      }
    }

    const component = components.get(name)
    let children: string[] = []
    let closed = true
    if (end === '>') {
      if (component && !component.content) {
        // Nothing can go inside it, so `<Divider>` ends where it is, as an
        // HTML void element does; a closing tag right after is taken with it.
        this.match(new RegExp(`\\s*</${name}\\s*>`, 'y'))
      } else {
        const inside = this.children(name, open)
        children = inside.children
        closed = inside.closed
      }
    }
    const type = name === '' ? '$Fragment' : component || !/^[A-Z]/.test(name) ? JSON.stringify(name) : name
    return { code: `$h(${type},{${attributes.join(',')}},[${children.join(',')}])`, closed }
  }

  /** `name="value"`, `name={expression}` or `name`; '' for something else, skipped. */
  private attribute(): string | null {
    const raw = this.match(/[A-Za-z_][\w:-]*/y)
    if (raw === null) {
      this.at++
      return ''
    }
    // stroke-width is strokeWidth, as React has it.
    const name = JSON.stringify(raw.replace(/[-:]([a-z])/g, (_, c: string) => c.toUpperCase()))
    if (this.match(/\s*=\s*/y) === null) {
      return this.at >= this.src.length ? null : `${name}:true`
    }
    const ch = this.src[this.at]
    if (ch === undefined) return null
    if (ch === '"' || ch === "'") {
      const end = this.src.indexOf(ch, this.at + 1)
      if (end < 0) return null
      const value = this.src.slice(this.at + 1, end)
      this.at = end + 1
      return `${name}:${JSON.stringify(entities(value))}`
    }
    if (ch === '{') {
      const code = this.braces()
      if (code === null) return null
      return code.trim() === '' ? '' : `${name}:(${code})`
    }
    const bare = this.match(/[^\s>/]+/y)
    return bare === null ? '' : `${name}:${JSON.stringify(bare)}`
  }

  private children(name: string, open: string[]): { children: string[]; closed: boolean } {
    const children: string[] = []
    const inside = [...open, name]
    let text = ''
    // Where a literal brace group ended: `{b}` of `\frac{a}{b}` follows one.
    let literalEnd = -1
    const flush = () => {
      if (text !== '') children.push(JSON.stringify(entities(text)))
      text = ''
    }
    const done = (closed: boolean) => {
      flush()
      return { children, closed }
    }
    if (inside.length > MAX_DEPTH) return done(false)

    while (this.at < this.src.length) {
      const ch = this.src[this.at]!
      if (ch === '`') {
        // Code in the text is text, braces and tags included.
        const run = this.match(/`+/y)!
        const close = new RegExp(`(?<!\`)\`{${run.length}}(?!\`)`, 'g')
        close.lastIndex = this.at
        const found = close.exec(this.src)
        if (found) {
          text += run + this.src.slice(this.at, found.index + run.length)
          this.at = found.index + run.length
        } else text += run
        continue
      }
      if (ch === '{') {
        // Braces belong to TeX after a command, ^, _ or another TeX group,
        // and are escaped after a backslash; otherwise they hold an expression.
        if (this.at === literalEnd || /(?:\\[A-Za-z]*|[\^_])$/.test(text)) {
          const group = this.literalGroup()
          text += group
          literalEnd = this.at
          continue
        }
        const code = this.braces()
        if (code === null) {
          this.at = this.src.length
          return done(false)
        }
        flush()
        if (code.trim() !== '') children.push(`(${code})`)
        continue
      }
      if (ch !== '<') {
        const run = this.match(/[^`{<]+/y)!
        text += run
        continue
      }

      const rest = this.src.slice(this.at, this.at + 80)
      if (rest.startsWith('<!--')) {
        const end = this.src.indexOf('-->', this.at)
        this.at = end < 0 ? this.src.length : end + 3
        continue
      }
      const closing = /^<\/([A-Za-z][\w.]*)?\s*>/.exec(rest)
      if (closing) {
        const tag = closing[1] ?? ''
        if (tag === name) {
          this.at += closing[0].length
          return done(true)
        }
        // The end of something further out: this one was never closed.
        if (open.includes(tag)) return done(true)
        this.at += closing[0].length
        // A stray one of ours is dropped; HTML's belongs to the text.
        if (!components.has(tag) && !/^[A-Z]/.test(tag)) text += closing[0]
        continue
      }
      const opening = /^<([A-Za-z][\w.]*)(?=[\s/>])/.exec(rest)
      if (rest.startsWith('<>') || (opening && isElement(opening[1]!, inside))) {
        const start = this.at
        const child = this.element(inside)
        if (child.code === null) {
          // Its opening tag is still being written, or never was finished.
          this.at = this.src.length
          if (!this.streaming) text += this.src.slice(start)
          return done(false)
        }
        flush()
        children.push(child.code)
        continue
      }
      if (this.streaming && /^<\/?[\w.]*$/.test(rest)) {
        this.at = this.src.length
        return done(false)
      }
      text += '<'
      this.at++
    }
    return done(false)
  }

  /** A balanced `{...}` taken as it is written. */
  private literalGroup(): string {
    const start = this.at
    let depth = 0
    while (this.at < this.src.length) {
      const ch = this.src[this.at++]
      if (ch === '\\') this.at++
      else if (ch === '{') depth++
      else if (ch === '}' && --depth === 0) break
    }
    return this.src.slice(start, this.at)
  }

  /** The JavaScript between `{` and its `}`; null when that has not come. */
  braces(): string | null {
    this.at++
    return this.js('}')
  }

  /**
   * JavaScript up to `until` (or the end of the source), without comments and
   * with its JSX turned to calls. Null when the source ends too early.
   */
  private js(until: '}' | null): string | null {
    let out = ''
    let depth = 0
    while (this.at < this.src.length) {
      const ch = this.src[this.at]!
      if (ch === '"' || ch === "'") {
        const text = this.match(ch === '"' ? /"(?:[^"\\\n]|\\[\s\S])*"/y : /'(?:[^'\\\n]|\\[\s\S])*'/y)
        if (text === null) return null
        out += text
      } else if (ch === '`') {
        const text = this.template()
        if (text === null) return null
        out += text
      } else if (ch === '/' && this.src[this.at + 1] === '/') {
        this.match(/[^\n]*/y)
      } else if (ch === '/' && this.src[this.at + 1] === '*') {
        const end = this.src.indexOf('*/', this.at + 2)
        if (end < 0) return null
        this.at = end + 2
        out += ' '
      } else if (ch === '<' && /[A-Za-z>]/.test(this.src[this.at + 1] ?? '') && startsValue(out)) {
        const element = this.element([])
        if (element.code === null || !element.closed) return null
        out += element.code
      } else {
        if (depth === 0 && ch === until) {
          this.at++
          return out
        }
        if (ch === '(' || ch === '[' || ch === '{') depth++
        else if (ch === ')' || ch === ']' || ch === '}') depth--
        out += ch
        this.at++
      }
    }
    return until === null ? out : null
  }

  private template(): string | null {
    let out = '`'
    this.at++
    while (this.at < this.src.length) {
      const ch = this.src[this.at]!
      if (ch === '\\') {
        out += this.src.slice(this.at, this.at + 2)
        this.at += 2
      } else if (ch === '`') {
        this.at++
        return `${out}\``
      } else if (ch === '$' && this.src[this.at + 1] === '{') {
        this.at++
        const code = this.braces()
        if (code === null) return null
        out += `\${${code}}`
      } else {
        out += ch
        this.at++
      }
    }
    return null
  }

  private match(pattern: RegExp): string | null {
    pattern.lastIndex = this.at
    const found = pattern.exec(this.src)
    if (!found) return null
    this.at += found[0].length
    return found[0]
  }
}

/** In text, a tag is an element when we have it, or a component's name; svg's shapes only within one. */
function isElement(name: string, inside: string[]) {
  const component = components.get(name)
  if (component) return !component.hidden || inside.includes('svg')
  return /^[A-Z]/.test(name)
}

/** Whether what follows `code` begins a value, so that `<` opens a tag rather than compares. */
function startsValue(code: string) {
  const before = code.trimEnd()
  return before === '' || /(?:[([{,;:?=&|!}>]|\breturn|\bdefault)$/.test(before)
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' }

function entities(text: string) {
  return text.replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/g, (_, name: string) => ENTITIES[name] ?? "'")
}
