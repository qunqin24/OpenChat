import { parse, parseExpressionAt, type Expression, type Program } from 'acorn'
import type { GenUIComponent, GenUIParam } from '@openchat/api-client'

import type { Piece } from './compile'
import { Closure, dict, globals, Interpreter, isDict, isFunction, Native, Scope, ScriptError, text, type Dict } from './interpreter'
import { coerce, components, MAX_NODES, type UINode } from './resolve'

/**
 * Runs an answer's program (compile.ts) and keeps its state.
 *
 * One runtime lives as long as its answer is on the page. Each render runs the
 * scripts and evaluates the elements afresh, as React runs a component; what
 * `useState` holds stays here between them. So when more of the answer
 * arrives, or a control is moved, the rest is drawn again around the values
 * the reader has set.
 *
 * What comes out is the same checked tree the older blocks give (resolve.ts):
 * components and parameters of the catalogue only, with a function of ours
 * where the model wrote a handler.
 */
export class AnswerRuntime {
  /** What hooks keep, by where the hook was called. */
  private state = new Map<string, unknown>()
  private parsed = new Map<string, Program | Expression>()
  private listeners = new Set<() => void>()
  private version = 0

  private send: ((message: string) => void) | undefined

  /** Gives scripts the way to send a message as the reader, while the page takes one. */
  connect(send: ((message: string) => void) | undefined) {
    this.send = send
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** Changes whenever the state does, so that the page renders again. */
  readonly getVersion = () => this.version

  /**
   * Draws the answer: for each piece, the nodes it comes to - none, when it
   * has nothing to show - or null for one that is not an element or that
   * cannot be drawn.
   */
  render(pieces: Piece[]): Rendered {
    return new Render(pieces, this).run()
  }

  /** The syntax tree of a piece of code; kept, as an answer is run many times over. */
  parse(code: string, kind: 'script' | 'expression', keep: boolean): Program | Expression {
    const key = `${kind}:${code}`
    const known = this.parsed.get(key)
    if (known) return known
    const options = { ecmaVersion: 2022, sourceType: 'script' } as const
    const tree = kind === 'script' ? parse(code, options) : parseExpressionAt(code, 0, options)
    if (keep) this.parsed.set(key, tree)
    return tree
  }

  read(key: string, initial: () => unknown): unknown {
    if (!this.state.has(key)) this.state.set(key, initial())
    return this.state.get(key)
  }

  write(key: string, value: unknown) {
    this.state.set(key, value)
  }

  /** Calls a handler, then draws again with whatever it changed. */
  fire(handler: Closure | Native, args: unknown[], pressed: boolean) {
    const event = new Event(pressed ? this.send : undefined)
    try {
      event.call(handler, args)
    } catch {
      // A handler that fails does nothing more: what it set before stands.
    }
    this.version++
    for (const listener of [...this.listeners]) listener()
    // Last, as the page may take the answer's controls away on sending.
    event.deliver()
  }
}

export interface Rendered {
  nodes: (UINode[] | null)[]
  /** What was dropped and why, for diagnostics. */
  issues: string[]
}

/** The interpreter during an event, when state may change and a message may go. */
class Event extends Interpreter {
  private message: string | null = null
  constructor(private send: ((message: string) => void) | undefined) {
    super(Math.random)
  }

  say(message: string) {
    if (this.send && message.trim() !== '') this.message = message.trim()
  }

  deliver() {
    if (this.message !== null) this.send?.(this.message)
  }
}

/** What JSX makes: a component and what it was given, not yet drawn. */
class ElementValue {
  constructor(
    readonly type: unknown,
    readonly props: Dict,
    readonly children: unknown[],
  ) {}
}

const FRAGMENT = new Native(() => undefined)
const createElement = new Native(([type, props, children]) => new ElementValue(type, props as Dict, children as unknown[]))

/** The nesting of components the answer itself defines. */
const MAX_DEPTH = 40

class Render {
  private interpreter = new Interpreter(steadyRandom())
  private issues: string[] = []
  private count = 0
  /** Whether the piece being drawn is all there; until it is, what it lacks is still to come. */
  private complete = true
  /** Where hooks are being called: a component's place, and how many it has called. */
  private frame: { path: string; hooks: number } | null = null

  constructor(
    private pieces: Piece[],
    private runtime: AnswerRuntime,
  ) {}

  run(): Rendered {
    const scope = new Scope()
    for (const [name, value] of Object.entries({ ...globals(), ...this.hooks() })) scope.declare(name, value)
    // The answer's own names sit over the built-in ones, and may replace them.
    const own = new Scope(scope)
    const scripts = { path: 'script', hooks: 0 }

    const nodes = this.pieces.map((piece, i): UINode[] | null => {
      this.interpreter.renew()
      if (piece.kind === 'script') {
        this.attempt(() => {
          this.frame = scripts
          this.interpreter.run(this.runtime.parse(piece.code, 'script', true) as Program, own, piece.code)
        })
        this.frame = null
        return null
      }
      if (piece.kind !== 'element' || piece.code === null) return null
      const { code, complete } = piece
      this.complete = complete
      const before = this.issues.length
      const drawn = this.attempt(() => {
        const tree = this.runtime.parse(code, 'expression', complete) as Expression
        return this.nodes(this.interpreter.evaluate(tree, own, code), `e${i}`, 0)
      })
      // Nothing to show is an answer too (`{done && ...}`), unless something went wrong.
      return drawn && (drawn.length > 0 || this.issues.length === before) ? drawn : null
    })
    return { nodes, issues: this.issues }
  }

  /** One part failing leaves the others as they are. */
  private attempt<T>(work: () => T): T | null {
    try {
      return work()
    } catch (error) {
      this.issues.push(error instanceof Error ? error.message : String(error))
      return null
    }
  }

  // --------------------------------------------------------------- hooks

  private hooks(): Dict {
    const { runtime } = this
    const next = () => {
      if (!this.frame) throw new ScriptError('hooks can only be called in a script or a component')
      return `${this.frame.path}#${this.frame.hooks++}`
    }
    const useState = new Native(([initial], on) => {
      const key = next()
      const value = runtime.read(key, () => (isFunction(initial) ? on.call(initial, []) : initial))
      const set = new Native(([change], from) => {
        // Set while drawing, it would draw for ever.
        if (from instanceof Event) runtime.write(key, isFunction(change) ? from.call(change, [runtime.read(key, () => value)]) : change)
      })
      return [value, set]
    })
    const useRef = new Native(([initial]) => runtime.read(next(), () => dict({ current: initial })))
    const useMemo = new Native(([make], on) => on.call(make, []))
    const useCallback = new Native(([callback]) => callback)
    const useEffect = new Native(() => undefined)
    const hooks = { useState, useRef, useMemo, useCallback, useEffect }
    return {
      ...hooks,
      React: dict({ ...hooks, Fragment: FRAGMENT }),
      Fragment: FRAGMENT,
      // What the compiler writes; named so that an answer's own `h` is no matter.
      $h: createElement,
      $Fragment: FRAGMENT,
      sendMessage: new Native(([message], from) => {
        if (from instanceof Event) from.say(text(message))
      }),
    }
  }

  // ---------------------------------------------------------------- tree

  /** What a value in the place of children comes to: elements, with text between them as Text. */
  private nodes(value: unknown, path: string, depth: number, allowed?: string[]): UINode[] {
    const out: UINode[] = []
    let words = ''
    let from = path
    const flush = () => {
      const body = dedent(words)
      if (body !== '' && (!allowed || allowed.includes('Text'))) out.push({ key: `${from}:text`, component: 'Text', props: { ...defaults('Text'), text: body } })
      words = ''
    }
    const visit = (item: unknown, at: string, level: number) => {
      this.interpreter.charge(1)
      if (level > MAX_DEPTH) throw new ScriptError('nested too deeply')
      if (item === null || item === undefined || typeof item === 'boolean') return
      if (Array.isArray(item)) {
        item.forEach((each, i) => visit(each, `${at}.${this.keyOf(each) ?? i}`, level + 1))
        return
      }
      if (item instanceof ElementValue) {
        if (item.type === FRAGMENT) {
          visit(item.children, at, level + 1)
          return
        }
        if (isFunction(item.type)) {
          flush()
          visit(this.component(item, at), at, level + 1)
          flush()
          return
        }
        flush()
        const node = this.attempt(() => this.node(item, at, level, allowed))
        if (node) out.push(node)
        return
      }
      if (isDict(item) && allowed?.length === 1) {
        // `series={[{ name, values }]}`: data where one kind of component goes.
        visit(new ElementValue(allowed[0], item, []), at, level + 1)
        return
      }
      if (typeof item === 'string' || typeof item === 'number') {
        if (words === '') from = at
        words += item
      } else this.issues.push(`${text(item).slice(0, 40)} cannot be drawn`)
    }
    visit(value, path, depth)
    flush()
    return out
  }

  private keyOf(value: unknown): string | null {
    const key = value instanceof ElementValue ? value.props.key : undefined
    return typeof key === 'string' || typeof key === 'number' ? `k${key}` : null
  }

  /** Calls a component the answer defines, with its own place for hooks. */
  private component(element: ElementValue, path: string): unknown {
    const outer = this.frame
    this.frame = { path, hooks: 0 }
    try {
      const children = element.children.length === 0 ? undefined : element.children.length === 1 ? element.children[0] : element.children
      return this.interpreter.call(element.type, [dict({ ...element.props, ...(children === undefined ? {} : { children }) })])
    } finally {
      this.frame = outer
    }
  }

  private node(element: ElementValue, path: string, depth: number, allowed?: string[]): UINode | null {
    const component = typeof element.type === 'string' ? components.get(element.type) : undefined
    if (!component) {
      this.issues.push(`unknown component ${text(element.type)}`)
      return null
    }
    if (allowed && !allowed.includes(component.name)) {
      this.issues.push(`${component.name} is not allowed here; expected ${allowed.join(' or ')}`)
      return null
    }
    if (++this.count > MAX_NODES) throw new ScriptError('too many components')

    const props: Record<string, unknown> = {}
    for (const param of component.params) {
      let raw = element.props[param.name]
      const fromChildren = raw === undefined && component.content === param.name && element.children.length > 0
      // An empty container is one whose contents are still to come.
      if (fromChildren || (raw === undefined && component.content === param.name && param.type === 'nodes')) raw = element.children
      const value = raw === undefined || raw === null ? undefined : this.prop(param, raw, `${path}.${param.name}`, depth + 1, fromChildren)
      if (value !== undefined) props[param.name] = value
      else if (param.required) {
        if (this.complete) this.issues.push(`${component.name} is missing ${param.name}`)
        return null
      } else if (param.default !== undefined) props[param.name] = param.default
    }
    if (component.name === 'Button') props.sends = sends(element.props.onClick)
    return { key: path, component: component.name, props }
  }

  private prop(param: GenUIParam, value: unknown, path: string, depth: number, children: boolean): unknown {
    switch (param.type) {
      case 'node':
        return this.nodes(value, path, depth, param.of)[0]
      case 'nodes':
        return this.nodes(value, path, depth, param.of)
      case 'action':
        return isFunction(value) ? this.handler(value, param.name === 'onClick') : undefined
      case 'string':
      case 'markdown': {
        if (!children) return coerce(param, value)
        const words = dedent(this.words(value))
        return words === '' ? undefined : param.type === 'string' ? words.replace(/\s+/g, ' ') : words
      }
      case 'options':
      case 'pairs':
        // The script's own objects have no prototype; coerce only reads them.
        return coerce(param, value)
      default:
        // `{"3"}` between tags is a value as much as `value={3}` is.
        return coerce(param, children && Array.isArray(value) && value.length === 1 ? value[0] : value)
    }
  }

  private words(value: unknown): string {
    if (Array.isArray(value)) return value.map((item) => this.words(item)).join('')
    if (value instanceof ElementValue) return value.type === FRAGMENT || value.type === 'Text' ? this.words(value.children) : ''
    return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
  }

  private handler(handler: Closure | Native, press: boolean) {
    const { runtime } = this
    return (value?: unknown) => {
      const nothing = new Native(() => undefined)
      const event = dict({ target: dict(), preventDefault: nothing, stopPropagation: nothing })
      runtime.fire(handler, [press ? event : value], press)
    }
  }
}

/** Whether pressing a button sends a message, so that it can be off when none can be sent. */
function sends(handler: unknown) {
  return handler instanceof Closure && /\bsendMessage\b/.test(handler.source.slice(handler.node.start, handler.node.end))
}

function defaults(name: string) {
  const component = components.get(name) as GenUIComponent
  return Object.fromEntries(component.params.flatMap((p) => (p.default === undefined ? [] : [[p.name, p.default]])))
}

/** Text as it was meant: without the indentation the markup around it gave it. */
function dedent(words: string): string {
  const lines = words.split('\n')
  const margins = lines.slice(1).filter((line) => line.trim() !== '').map((line) => /^[ \t]*/.exec(line)![0].length)
  const margin = margins.length > 0 ? Math.min(...margins) : 0
  return lines.map((line, i) => (i === 0 ? line : line.slice(margin))).join('\n').trim()
}

/** The same numbers at every render, or a drawing made with them would never hold still. */
function steadyRandom() {
  let seed = 0x2f6e2b1
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
