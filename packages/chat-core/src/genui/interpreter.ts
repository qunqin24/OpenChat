import type * as ESTree from 'acorn'

/**
 * An interpreter for the JavaScript in an answer (compile.ts, runtime.ts).
 *
 * The code is the model's, so it is never handed to the engine: there is no
 * eval here. It is walked as a syntax tree, and what it can reach is what this
 * file gives it - the language, plain data, and the handful of globals below.
 * There is no page, no network, no storage and no way to the host's objects:
 * its functions are ours (`Closure`, `Native`), its objects have no prototype,
 * and a method exists only if it is on a list. It runs the same in a browser
 * and in React Native, where there is no iframe or worker to put it in.
 *
 * Every run has a budget of steps, so a loop without end is an error rather
 * than a frozen page.
 */

export class ScriptError extends Error {}

/** The steps one render, or one event, may take. */
const MAX_STEPS = 400_000
/** Interpreted calls within calls: each takes several of the host's frames. */
const MAX_CALLS = 100
/** The longest string or array a script may make. */
const MAX_LENGTH = 100_000

type Node = ESTree.Node
type FunctionNode = ESTree.ArrowFunctionExpression | ESTree.FunctionExpression | ESTree.FunctionDeclaration

/** A function written in the answer. */
export class Closure {
  constructor(
    readonly node: FunctionNode,
    readonly scope: Scope,
    readonly source: string,
  ) {}
}

/** A function of ours that scripts may call, with its static members. */
export class Native {
  constructor(
    readonly call: (args: unknown[], interpreter: Interpreter) => unknown,
    readonly members: Record<string, unknown> = {},
    readonly construct?: (args: unknown[], interpreter: Interpreter) => unknown,
  ) {}
}

export type Dict = Record<string, unknown>
export const dict = (entries: Dict = {}): Dict => Object.assign(Object.create(null) as Dict, entries)

interface Binding {
  value: unknown
  constant: boolean
}

export class Scope {
  private bindings = new Map<string, Binding>()
  constructor(private parent: Scope | null = null) {}

  declare(name: string, value: unknown, constant = false) {
    this.bindings.set(name, { value, constant })
  }

  find(name: string): Binding | undefined {
    for (let scope: Scope | null = this; scope; scope = scope.parent) { // eslint-disable-line @typescript-eslint/no-this-alias
      const binding = scope.bindings.get(name)
      if (binding) return binding
    }
    return undefined
  }
}

/** How a statement ended, when not by running to its end. */
type Completion = { type: 'return'; value: unknown } | { type: 'break' } | { type: 'continue' } | undefined
const BREAK: Completion = { type: 'break' }
const CONTINUE: Completion = { type: 'continue' }

/** What an optional chain that met null or undefined stops with. */
const SHORT = Symbol('short')

export class Interpreter {
  private steps = 0
  private spent = 0
  private calls = 0

  /** `random` is what Math.random gives. */
  constructor(readonly random: () => number) {}

  /** Runs a script's statements in `scope`, where what they declare stays. */
  run(program: ESTree.Program, scope: Scope, source: string) {
    this.source = source
    this.hoist(program.body, scope)
    for (const statement of program.body) this.exec(statement as ESTree.Statement, scope)
  }

  evaluate(expression: ESTree.Expression, scope: Scope, source: string): unknown {
    this.source = source
    return this.eval(expression, scope)
  }

  private source = ''

  call(target: unknown, args: unknown[]): unknown {
    if (target instanceof Native) {
      this.tick()
      return target.call(args, this)
    }
    if (!(target instanceof Closure)) throw new ScriptError('not a function')
    if (this.calls >= MAX_CALLS) throw new ScriptError('too many nested calls')
    this.calls++
    const outer = this.source
    this.source = target.source
    try {
      const scope = new Scope(target.scope)
      target.node.params.forEach((param, i) => {
        if (param.type === 'RestElement') this.bind(param.argument, args.slice(i), scope, 'let')
        else this.bind(param, args[i], scope, 'let')
      })
      const { body } = target.node
      if (body.type !== 'BlockStatement') return this.eval(body, scope)
      const completion = this.block(body.body, scope)
      return completion?.type === 'return' ? completion.value : undefined
    } finally {
      this.source = outer
      this.calls--
    }
  }

  private tick() {
    this.charge(1)
  }

  /**
   * A fresh budget, for the next part of an answer: one that runs away takes
   * only itself down. All of them together have a limit too.
   */
  renew() {
    this.spent += this.steps
    this.steps = this.spent > MAX_STEPS * 4 ? MAX_STEPS : 0
    this.calls = 0
  }

  /** Takes `steps` from the budget, for work the host does in one go. */
  charge(steps: number) {
    this.steps += steps
    if (this.steps > MAX_STEPS) throw new ScriptError('the script ran for too long')
  }

  /** Long text costs too, or a loop could fill the memory with it. */
  private made(value: unknown) {
    if (typeof value === 'string' && value.length > 64) this.charge(value.length >> 6)
    return value
  }

  // ------------------------------------------------------------ statements

  /** Function declarations can be called before the line they are on. */
  private hoist(body: Node[], scope: Scope) {
    for (const statement of body) {
      if (statement.type === 'FunctionDeclaration') {
        const node = statement as ESTree.FunctionDeclaration
        this.supported(node)
        scope.declare(node.id.name, new Closure(node, scope, this.source))
      }
    }
  }

  private supported(node: FunctionNode) {
    if (node.async || node.generator) throw new ScriptError('async and generator functions are not available')
  }

  private block(body: ESTree.Statement[], scope: Scope): Completion {
    this.hoist(body, scope)
    for (const statement of body) {
      const completion = this.exec(statement, scope)
      if (completion) return completion
    }
    return undefined
  }

  private exec(node: ESTree.Statement, scope: Scope): Completion {
    this.tick()
    switch (node.type) {
      case 'ExpressionStatement':
        this.eval(node.expression, scope)
        return undefined
      case 'VariableDeclaration':
        for (const d of node.declarations) {
          this.bind(d.id, d.init ? this.eval(d.init, scope) : undefined, scope, node.kind === 'const' ? 'const' : 'let')
        }
        return undefined
      case 'FunctionDeclaration':
      case 'EmptyStatement':
        return undefined
      case 'ReturnStatement':
        return { type: 'return', value: node.argument ? this.eval(node.argument, scope) : undefined }
      case 'BlockStatement':
        return this.block(node.body, new Scope(scope))
      case 'IfStatement':
        if (this.eval(node.test, scope)) return this.exec(node.consequent, scope)
        return node.alternate ? this.exec(node.alternate, scope) : undefined
      case 'ForStatement': {
        let loop = new Scope(scope)
        if (node.init?.type === 'VariableDeclaration') this.exec(node.init, loop)
        else if (node.init) this.eval(node.init, loop)
        const names = node.init?.type === 'VariableDeclaration' ? node.init.declarations.flatMap((d) => (d.id.type === 'Identifier' ? [d.id.name] : [])) : []
        while (!node.test || this.eval(node.test, loop)) {
          const completion = this.exec(node.body, loop)
          if (completion?.type === 'return') return completion
          if (completion?.type === 'break') break
          // Each turn has its own variables, for the functions made in it.
          const next = new Scope(scope)
          for (const name of names) next.declare(name, loop.find(name)!.value)
          loop = next
          if (node.update) this.eval(node.update, loop)
        }
        return undefined
      }
      case 'ForOfStatement':
      case 'ForInStatement': {
        const over = this.eval(node.right, scope)
        const items = node.type === 'ForOfStatement' ? toArray(over) : over === null || over === undefined ? [] : keysOf(over)
        for (const item of items) {
          const turn = new Scope(scope)
          if (node.left.type === 'VariableDeclaration') {
            this.bind(node.left.declarations[0]!.id, item, turn, node.left.kind === 'const' ? 'const' : 'let')
          } else this.bind(node.left, item, turn, 'assign')
          const completion = this.exec(node.body, turn)
          if (completion?.type === 'return') return completion
          if (completion?.type === 'break') break
        }
        return undefined
      }
      case 'WhileStatement':
      case 'DoWhileStatement': {
        if (node.type === 'WhileStatement' && !this.eval(node.test, scope)) return undefined
        do {
          const completion = this.exec(node.body, scope)
          if (completion?.type === 'return') return completion
          if (completion?.type === 'break') break
        } while (this.eval(node.test, scope))
        return undefined
      }
      case 'BreakStatement':
      case 'ContinueStatement':
        if (node.label) throw new ScriptError('labels are not available')
        return node.type === 'BreakStatement' ? BREAK : CONTINUE
      case 'SwitchStatement': {
        const value = this.eval(node.discriminant, scope)
        const inner = new Scope(scope)
        let from = node.cases.findIndex((c) => c.test && this.eval(c.test, inner) === value)
        if (from < 0) from = node.cases.findIndex((c) => !c.test)
        if (from < 0) return undefined
        for (const c of node.cases.slice(from)) {
          const completion = this.block(c.consequent, inner)
          if (completion?.type === 'break') return undefined
          if (completion) return completion
        }
        return undefined
      }
      case 'ThrowStatement':
        throw new ScriptError(text(this.eval(node.argument, scope)))
      case 'TryStatement': {
        let completion: Completion
        try {
          completion = this.exec(node.block, scope)
        } catch (error) {
          // Running out of steps is not the script's to catch.
          if (this.steps > MAX_STEPS || !node.handler) throw error
          const caught = new Scope(scope)
          const message = error instanceof Error ? error.message : String(error)
          if (node.handler.param) this.bind(node.handler.param, dict({ message }), caught, 'let')
          completion = this.exec(node.handler.body, caught)
        }
        return (node.finalizer && this.exec(node.finalizer, scope)) || completion
      }
      default:
        throw new ScriptError(`${node.type} is not available`)
    }
  }

  // ------------------------------------------------------------- patterns

  private bind(pattern: ESTree.Pattern, value: unknown, scope: Scope, how: 'let' | 'const' | 'assign') {
    switch (pattern.type) {
      case 'Identifier':
        if (how === 'assign') this.assign(pattern.name, value, scope)
        else scope.declare(pattern.name, value, how === 'const')
        return
      case 'AssignmentPattern':
        this.bind(pattern.left, value === undefined ? this.eval(pattern.right, scope) : value, scope, how)
        return
      case 'ArrayPattern': {
        const items = toArray(value)
        pattern.elements.forEach((element, i) => {
          if (element?.type === 'RestElement') this.bind(element.argument, items.slice(i), scope, how)
          else if (element) this.bind(element, items[i], scope, how)
        })
        return
      }
      case 'ObjectPattern': {
        const taken = new Set<string>()
        for (const property of pattern.properties) {
          if (property.type === 'RestElement') {
            const rest = dict()
            for (const key of keysOf(value)) if (!taken.has(key)) rest[key] = this.get(value, key)
            this.bind(property.argument, rest, scope, how)
          } else {
            const key = this.key(property.key, property.computed, scope)
            taken.add(key)
            this.bind(property.value, this.get(value, key), scope, how)
          }
        }
        return
      }
      case 'MemberExpression':
        if (pattern.object.type === 'Super') throw new ScriptError('classes are not available')
        this.set(this.eval(pattern.object, scope), this.key(pattern.property, pattern.computed, scope), value)
        return
      default:
        throw new ScriptError(`${pattern.type} is not available`)
    }
  }

  private assign(name: string, value: unknown, scope: Scope) {
    const binding = scope.find(name)
    if (!binding) throw new ScriptError(`${name} is not defined`)
    if (binding.constant) throw new ScriptError(`${name} is a constant`)
    binding.value = value
  }

  private key(node: ESTree.Expression | ESTree.PrivateIdentifier, computed: boolean, scope: Scope): string {
    if (node.type === 'PrivateIdentifier') throw new ScriptError('classes are not available')
    if (!computed && node.type === 'Identifier') return node.name
    return text(this.eval(node, scope))
  }

  // ---------------------------------------------------------- expressions

  private eval(node: ESTree.Expression, scope: Scope): unknown {
    this.tick()
    switch (node.type) {
      case 'Literal':
        // The host's matcher can be made to run for ever, out of the budget's reach.
        if (node.regex) throw new ScriptError('regular expressions are not available')
        if (typeof node.value === 'bigint') throw new ScriptError('BigInt is not available')
        return node.value
      case 'TemplateLiteral': {
        let out = ''
        node.quasis.forEach((quasi, i) => {
          out += quasi.value.cooked ?? ''
          const expression = node.expressions[i]
          if (expression) out += text(this.eval(expression, scope))
        })
        return this.made(sized(out))
      }
      case 'Identifier': {
        if (node.name === 'undefined') return undefined
        const binding = scope.find(node.name)
        if (!binding) throw new ScriptError(`${node.name} is not defined`)
        return binding.value
      }
      case 'ParenthesizedExpression':
        return this.eval(node.expression, scope)
      case 'ArrayExpression': {
        const items: unknown[] = []
        for (const element of node.elements) {
          if (element?.type === 'SpreadElement') items.push(...toArray(this.eval(element.argument, scope)))
          else items.push(element ? this.eval(element, scope) : undefined)
        }
        this.charge(items.length)
        return sized(items)
      }
      case 'ObjectExpression': {
        const object = dict()
        for (const property of node.properties) {
          if (property.type === 'SpreadElement') {
            const from = this.eval(property.argument, scope)
            if (from !== null && from !== undefined) for (const key of keysOf(from)) object[key] = this.get(from, key)
          } else {
            if (property.kind !== 'init') throw new ScriptError('getters and setters are not available')
            object[this.key(property.key, property.computed, scope)] = this.eval(property.value, scope)
          }
        }
        return object
      }
      case 'ArrowFunctionExpression':
      case 'FunctionExpression':
        this.supported(node)
        return new Closure(node, scope, this.source)
      case 'UnaryExpression': {
        if (node.operator === 'typeof' && node.argument.type === 'Identifier' && !scope.find(node.argument.name)) return 'undefined'
        if (node.operator === 'delete') {
          if (node.argument.type !== 'MemberExpression') return true
          const object = this.eval(node.argument.object as ESTree.Expression, scope)
          if (!isDict(object)) throw new ScriptError('only a property of an object can be deleted')
          return delete object[this.key(node.argument.property, node.argument.computed, scope)]
        }
        const value = this.eval(node.argument, scope)
        switch (node.operator) {
          case '!':
            return !value
          case '-':
            return -number(value)
          case '+':
            return number(value)
          case '~':
            return ~number(value)
          case 'typeof':
            return value instanceof Closure || value instanceof Native ? 'function' : typeof value
          default:
            return undefined
        }
      }
      case 'UpdateExpression': {
        const before = number(this.eval(node.argument, scope))
        const after = node.operator === '++' ? before + 1 : before - 1
        this.bind(node.argument as ESTree.Pattern, after, scope, 'assign')
        return node.prefix ? after : before
      }
      case 'BinaryExpression':
        if (node.left.type === 'PrivateIdentifier') throw new ScriptError('classes are not available')
        return this.made(binary(node.operator, this.eval(node.left, scope), this.eval(node.right, scope)))
      case 'LogicalExpression': {
        const left = this.eval(node.left, scope)
        if (node.operator === '&&' ? !left : node.operator === '||' ? left : left !== null && left !== undefined) return left
        return this.eval(node.right, scope)
      }
      case 'ConditionalExpression':
        return this.eval(this.eval(node.test, scope) ? node.consequent : node.alternate, scope)
      case 'AssignmentExpression': {
        if (node.operator === '=') {
          const value = this.eval(node.right, scope)
          this.bind(node.left, value, scope, 'assign')
          return value
        }
        const before = this.eval(node.left as ESTree.Expression, scope)
        const operator = node.operator.slice(0, -1)
        if (operator === '&&' ? !before : operator === '||' ? before : operator === '??' && before !== null && before !== undefined) return before
        const right = this.eval(node.right, scope)
        const value = ['&&', '||', '??'].includes(operator) ? right : this.made(binary(operator, before, right))
        this.bind(node.left, value, scope, 'assign')
        return value
      }
      case 'SequenceExpression':
        return node.expressions.reduce<unknown>((_, expression) => this.eval(expression, scope), undefined)
      case 'ChainExpression': {
        const value = this.eval(node.expression, scope)
        return value === SHORT ? undefined : value
      }
      case 'MemberExpression': {
        if (node.object.type === 'Super') throw new ScriptError('classes are not available')
        const object = this.eval(node.object, scope)
        if (object === SHORT || (node.optional && (object === null || object === undefined))) return SHORT
        return this.get(object, this.key(node.property, node.computed, scope))
      }
      case 'CallExpression': {
        if (node.callee.type === 'Super') throw new ScriptError('classes are not available')
        const callee = this.eval(node.callee, scope)
        if (callee === SHORT || (node.optional && (callee === null || callee === undefined))) return SHORT
        if (!(callee instanceof Closure) && !(callee instanceof Native)) {
          throw new ScriptError(`${this.source.slice(node.callee.start, node.callee.end).slice(0, 60)} is not a function`)
        }
        return this.call(callee, this.args(node.arguments, scope))
      }
      case 'NewExpression': {
        const callee = this.eval(node.callee, scope)
        if (!(callee instanceof Native) || !callee.construct) throw new ScriptError('this cannot be constructed')
        return callee.construct(this.args(node.arguments, scope), this)
      }
      default:
        throw new ScriptError(`${node.type} is not available`)
    }
  }

  private args(nodes: (ESTree.Expression | ESTree.SpreadElement)[], scope: Scope): unknown[] {
    return nodes.flatMap((node) =>
      node.type === 'SpreadElement' ? toArray(this.eval(node.argument, scope)) : [this.eval(node, scope)],
    )
  }

  // ------------------------------------------------------------- members

  get(object: unknown, key: string): unknown {
    if (object === null || object === undefined) throw new ScriptError(`cannot read ${key} of ${object}`)
    if (Array.isArray(object)) {
      if (key === 'length') return object.length
      if (/^\d+$/.test(key)) return object[Number(key)]
      return ARRAY_METHODS.has(key) ? new Native((args, on) => on.arrayMethod(object, key, args)) : undefined
    }
    if (typeof object === 'string' && (key === 'length' || /^\d+$/.test(key))) {
      return key === 'length' ? object.length : object[Number(key)]
    }
    if (typeof object !== 'object') {
      const methods = typeof object === 'string' ? STRING_METHODS : typeof object === 'number' ? NUMBER_METHODS : null
      if (methods?.has(key)) return new Native((args, on) => on.primitiveMethod(object as string | number, key, args))
      // Controls hand over their value itself; written as if it were React's
      // event (`e.target.value`), it reads as one.
      if (key === 'target' || key === 'currentTarget') return dict({ value: object, checked: object })
      if (key === 'toString') return new Native(() => text(object))
      return undefined
    }
    if (object instanceof Native) return Object.hasOwn(object.members, key) ? object.members[key] : undefined
    if (object instanceof Date) {
      if (!/^(?:(?:get|set)[A-Z]\w*|to(?:ISO|JSON|Date|Time|Locale(?:Date|Time)?|)String|toJSON|valueOf)$/.test(key)) return undefined
      return new Native((args) => (object as unknown as Record<string, (...a: unknown[]) => unknown>)[key]?.(...args.map(plainArgument)))
    }
    if (object instanceof Set || object instanceof Map) return key === 'size' ? object.size : collectionMethod(object, key)
    if (isDict(object)) {
      if (key in object) return object[key]
      return key === 'hasOwnProperty' ? new Native(([name]) => text(name) in object) : undefined
    }
    return undefined
  }

  private set(object: unknown, key: string, value: unknown) {
    if (Array.isArray(object)) {
      if (key === 'length') object.length = Math.min(number(value), object.length)
      else if (/^\d+$/.test(key) && Number(key) < MAX_LENGTH) object[Number(key)] = value
      else throw new ScriptError(`cannot set ${key} of an array`)
    } else if (isDict(object)) object[key] = value
    else throw new ScriptError(`cannot set ${key}`)
  }

  /** A script's function as one the host's own methods can call. */
  private callback(value: unknown) {
    return value instanceof Closure || value instanceof Native ? (...args: unknown[]) => this.call(value, args) : value
  }

  private arrayMethod(array: unknown[], name: string, args: unknown[]): unknown {
    if (name === 'join') return sized(array.map((item) => (item === null || item === undefined ? '' : text(item))).join(args[0] === undefined ? ',' : text(args[0])))
    if (name === 'toString') return text(array)
    if (name === 'keys') return array.map((_, i) => i)
    if (name === 'values') return [...array]
    if (name === 'entries') return array.map((item, i) => [i, item])
    if ((name === 'sort' || name === 'toSorted') && args[0] === undefined) {
      const sorted = [...array].sort((a, b) => (text(a) < text(b) ? -1 : text(a) > text(b) ? 1 : 0))
      return name === 'sort' ? Object.assign(array, sorted) : sorted
    }
    const target = name === 'toSorted' || name === 'toReversed' || name === 'toSpliced' ? [...array] : array
    // The copying forms are new enough to be missing from some engines.
    const method = { toSorted: 'sort', toReversed: 'reverse', toSpliced: 'splice' }[name] ?? name
    this.charge(array.length)
    const result = (target as unknown as Record<string, (...a: unknown[]) => unknown>)[method]!(...args.map((arg, i) => (i === 0 && CALLING_METHODS.has(method) ? this.callback(arg) : arg)))
    sized(target)
    if (Array.isArray(result)) sized(result)
    return name === 'toSpliced' ? target : result
  }

  private primitiveMethod(value: string | number, name: string, args: unknown[]): unknown {
    if (name === 'repeat' && String(value).length * number(args[0]) > MAX_LENGTH) throw new ScriptError('the text is too long')
    if ((name === 'padStart' || name === 'padEnd') && number(args[0]) > MAX_LENGTH) throw new ScriptError('the text is too long')
    const method = (value as unknown as Record<string, (...a: unknown[]) => unknown>)[name]!
    const result = method.apply(value, args.map((arg) => (isFunction(arg) ? this.callback(arg) : plainArgument(arg))))
    return this.made(typeof result === 'string' ? sized(result) : result)
  }
}

const ARRAY_METHODS = new Set(
  ('at concat every fill filter find findIndex findLast findLastIndex flat flatMap forEach includes indexOf join lastIndexOf map pop push ' +
    'reduce reduceRight reverse shift slice some sort splice toReversed toSorted toSpliced toString unshift keys values entries').split(' '),
)
/** Those that call their first argument; the rest take a function as they take any value. */
const CALLING_METHODS = new Set('every filter find findIndex findLast findLastIndex flatMap forEach map reduce reduceRight some sort'.split(' '))
const STRING_METHODS = new Set(
  ('at charAt charCodeAt codePointAt concat endsWith includes indexOf lastIndexOf localeCompare normalize padEnd padStart repeat replace ' +
    'replaceAll slice split startsWith substring substr toLocaleLowerCase toLocaleUpperCase toLowerCase toUpperCase toString trim trimEnd trimStart').split(' '),
)
const NUMBER_METHODS = new Set(['toFixed', 'toPrecision', 'toExponential', 'toLocaleString', 'toString'])

function collectionMethod(collection: Set<unknown> | Map<unknown, unknown>, name: string): Native | undefined {
  switch (name) {
    case 'has':
      return new Native(([key]) => collection.has(key))
    case 'delete':
      return new Native(([key]) => collection.delete(key))
    case 'clear':
      return new Native(() => collection.clear())
    case 'add':
      return collection instanceof Set ? new Native(([value]) => collection.add(value)) : undefined
    case 'get':
      return collection instanceof Map ? new Native(([key]) => collection.get(key)) : undefined
    case 'set':
      return collection instanceof Map ? new Native(([key, value]) => collection.set(key, value)) : undefined
    case 'keys':
      return new Native(() => [...collection.keys()])
    case 'values':
      return new Native(() => [...collection.values()])
    case 'entries':
      return new Native(() => [...collection.entries()])
    case 'forEach':
      return new Native(([each], on) => collection.forEach((value, key) => on.call(each, [value, key])))
    default:
      return undefined
  }
}

// -------------------------------------------------------------- values

export const isFunction = (value: unknown): value is Closure | Native => value instanceof Closure || value instanceof Native

/** An object a script made: ours have no prototype, the host's do. */
export function isDict(value: unknown): value is Dict {
  return typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === null
}

function sized<T extends string | unknown[]>(value: T): T {
  if (value.length > MAX_LENGTH) throw new ScriptError(typeof value === 'string' ? 'the text is too long' : 'the list is too long')
  return value
}

/** A value as text, as String() has it, without reaching for a toString that is not there. */
export function text(value: unknown, depth = 0): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return depth > 8 ? '' : sized(value.map((item) => (item === null || item === undefined ? '' : text(item, depth + 1))).join(','))
  if (isFunction(value)) return 'function'
  if (value instanceof Date) return String(value)
  if (typeof value === 'object' && value !== null) return '[object Object]'
  return String(value)
}

/** A value for arithmetic or comparison: a date is its time, an object its text. */
function primitive(value: unknown, dates: 'time' | 'text' = 'time'): string | number | boolean | null | undefined {
  if (value instanceof Date) return dates === 'time' ? value.getTime() : String(value)
  if (typeof value === 'object' && value !== null) return text(value)
  return value as string | number | boolean | null | undefined
}

export const number = (value: unknown) => Number(primitive(value))

/** Data for a method of the host's: what it could call into is left behind. */
function plainArgument(value: unknown): unknown {
  if (isFunction(value)) return undefined
  if (Array.isArray(value)) return value.map((item) => (typeof item === 'object' ? undefined : item))
  if (isDict(value)) return Object.fromEntries(Object.entries(value).filter(([, v]) => typeof v !== 'object' && !isFunction(v)))
  return value
}

export function toArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  if (typeof value === 'string' || value instanceof Set) return [...value]
  if (value instanceof Map) return [...value.entries()]
  throw new ScriptError(`${text(value).slice(0, 40)} is not a list`)
}

function keysOf(value: unknown): string[] {
  if (Array.isArray(value) || typeof value === 'string') return Array.from(value, (_, i) => String(i))
  return isDict(value) ? Object.keys(value) : []
}

function binary(operator: string, left: unknown, right: unknown): unknown {
  switch (operator) {
    case '===':
      return left === right
    case '!==':
      return left !== right
    case '==':
      return looselyEqual(left, right)
    case '!=':
      return !looselyEqual(left, right)
    case '+': {
      const a = primitive(left, 'text')
      const b = primitive(right, 'text')
      return typeof a === 'string' || typeof b === 'string' ? sized(String(a) + String(b)) : Number(a) + Number(b)
    }
    case '-':
      return number(left) - number(right)
    case '*':
      return number(left) * number(right)
    case '/':
      return number(left) / number(right)
    case '%':
      return number(left) % number(right)
    case '**':
      return number(left) ** number(right)
    case '|':
      return number(left) | number(right)
    case '&':
      return number(left) & number(right)
    case '^':
      return number(left) ^ number(right)
    case '<<':
      return number(left) << number(right)
    case '>>':
      return number(left) >> number(right)
    case '>>>':
      return number(left) >>> number(right)
    case 'in':
      return Array.isArray(right) ? number(left) in right : isDict(right) && text(left) in right
    case '<':
    case '>':
    case '<=':
    case '>=': {
      const a = primitive(left)
      const b = primitive(right)
      const [x, y] = typeof a === 'string' && typeof b === 'string' ? [a, b] : [Number(a), Number(b)]
      return operator === '<' ? x < y : operator === '>' ? x > y : operator === '<=' ? x <= y : x >= y
    }
    default:
      throw new ScriptError(`${operator} is not available`)
  }
}

function looselyEqual(left: unknown, right: unknown) {
  if (typeof left === 'object' && typeof right === 'object') return left === right || (left ?? null) === (right ?? null)
  return primitive(left) == primitive(right)
}

// ------------------------------------------------------------- globals

/** JSON's objects as the script's own, without a prototype. */
function adopt(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(adopt)
  if (typeof value === 'object' && value !== null) return dict(Object.fromEntries(Object.entries(value).map(([k, v]) => [k, adopt(v)])))
  return value
}

/** The reverse, for JSON.stringify: functions are left out, as it does. */
function release(value: unknown, on: Interpreter, depth = 0): unknown {
  on.charge(1)
  if (depth > 40) throw new ScriptError('nested too deeply')
  if (isFunction(value)) return undefined
  if (Array.isArray(value)) return value.map((item) => release(item, on, depth + 1))
  if (isDict(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, release(v, on, depth + 1)]))
  return value
}

function maths(): Dict {
  const members = dict()
  for (const name of Object.getOwnPropertyNames(Math)) {
    const member = (Math as unknown as Dict)[name]
    members[name] = typeof member === 'function' ? new Native((args) => (member as (...a: number[]) => number)(...args.map(number))) : member
  }
  members.random = new Native((_, on) => on.random())
  return members
}

function formatter(make: (locale: string | undefined, options: Dict | undefined) => { format: (value: never) => string }, value: (raw: unknown) => unknown): Native {
  const construct = ([locale, options]: unknown[]) => {
    const format = make(typeof locale === 'string' ? locale : undefined, isDict(options) ? (plainArgument(options) as Dict) : undefined)
    return dict({ format: new Native(([raw]) => format.format(value(raw) as never)) })
  }
  return new Native(construct, {}, construct)
}

/** What every script finds defined. */
export function globals(): Dict {
  const date = (args: unknown[]) =>
    args.length === 0 ? new Date() : args.length === 1 ? new Date(primitive(args[0]) as string | number) : new Date(...(args.map(number) as [number, number]))
  const list = (args: unknown[], on: Interpreter) => {
    if (args.length !== 1 || typeof args[0] !== 'number') return [...args]
    if (!(args[0] >= 0 && args[0] <= MAX_LENGTH)) throw new ScriptError('the list is too long')
    on.charge(args[0])
    return new Array<unknown>(Math.floor(args[0])).fill(undefined)
  }
  const isList = new Native(([value]) => Array.isArray(value))
  const quiet = new Native(() => undefined)
  return {
    NaN,
    Infinity,
    Math: maths(),
    JSON: dict({
      parse: new Native(([value]) => adopt(JSON.parse(text(value)))),
      stringify: new Native(([value, , space], on) => JSON.stringify(release(value, on), null, typeof space === 'number' ? space : undefined)),
    }),
    Number: new Native((args) => (args.length === 0 ? 0 : number(args[0])), {
      isInteger: new Native(([value]) => Number.isInteger(value)),
      isFinite: new Native(([value]) => Number.isFinite(value)),
      isNaN: new Native(([value]) => Number.isNaN(value)),
      parseFloat: new Native(([value]) => parseFloat(text(value))),
      parseInt: new Native(([value, radix]) => parseInt(text(value), radix === undefined ? undefined : number(radix))),
      EPSILON: Number.EPSILON,
      MAX_SAFE_INTEGER: Number.MAX_SAFE_INTEGER,
      MIN_SAFE_INTEGER: Number.MIN_SAFE_INTEGER,
      MAX_VALUE: Number.MAX_VALUE,
    }),
    String: new Native((args) => (args.length === 0 ? '' : text(args[0])), {
      fromCharCode: new Native((args) => String.fromCharCode(...args.map(number))),
    }),
    Boolean: new Native(([value]) => Boolean(value)),
    Array: new Native(
      list,
      {
        isArray: isList,
        of: new Native((args) => [...args]),
        from: new Native(([from, map], on) => {
          const items = isDict(from) ? list([number(from.length ?? 0)], on) : [...toArray(from)]
          return map === undefined ? items : items.map((item, i) => on.call(map, [item, i]))
        }),
      },
      list,
    ),
    Object: new Native(([value]) => value ?? dict(), {
      keys: new Native(([value]) => keysOf(value)),
      values: new Native(([value], on) => keysOf(value).map((key) => on.get(value, key))),
      entries: new Native(([value], on) => keysOf(value).map((key) => [key, on.get(value, key)])),
      fromEntries: new Native(([entries]) => {
        const object = dict()
        for (const entry of toArray(entries)) {
          const [key, value] = toArray(entry)
          object[text(key)] = value
        }
        return object
      }),
      assign: new Native(([target, ...sources], on) => {
        if (!isDict(target)) throw new ScriptError('Object.assign needs an object')
        for (const source of sources) if (source !== null && source !== undefined) for (const key of keysOf(source)) target[key] = on.get(source, key)
        return target
      }),
      freeze: new Native(([value]) => value),
    }),
    Date: new Native(() => String(new Date()), { now: new Native(() => Date.now()), parse: new Native(([value]) => Date.parse(text(value))) }, date),
    Set: new Native(() => undefined, {}, ([items]) => new Set(items === undefined || items === null ? [] : toArray(items))),
    Map: new Native(() => undefined, {}, ([items]) => new Map((items === undefined || items === null ? [] : toArray(items)).map((entry) => toArray(entry) as [unknown, unknown]))),
    Intl: dict({
      NumberFormat: formatter((locale, options) => new Intl.NumberFormat(locale, options), number),
      DateTimeFormat: formatter((locale, options) => new Intl.DateTimeFormat(locale, options), (raw) => (raw instanceof Date ? raw : new Date(raw === undefined ? Date.now() : (primitive(raw) as string | number)))),
    }),
    console: dict({ log: quiet, warn: quiet, error: quiet, info: quiet }),
    parseInt: new Native(([value, radix]) => parseInt(text(value), radix === undefined ? undefined : number(radix))),
    parseFloat: new Native(([value]) => parseFloat(text(value))),
    isNaN: new Native(([value]) => Number.isNaN(number(value))),
    isFinite: new Native(([value]) => Number.isFinite(number(value))),
  }
}
