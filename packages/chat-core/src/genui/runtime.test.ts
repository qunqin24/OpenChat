import { describe, expect, it } from 'vitest'

import { compileAnswer } from './compile'
import type { UINode } from './resolve'
import { AnswerRuntime } from './runtime'

function open(text: string) {
  const runtime = new AnswerRuntime()
  let source = text
  let streaming = false
  const draw = () => runtime.render(compileAnswer(source, streaming))
  return {
    runtime,
    draw,
    nodes: () => draw().nodes.flatMap((n) => n ?? []),
    write: (next: string, more = false) => {
      source = next
      streaming = more
    },
  }
}
const drawn = (text: string) => open(text).nodes()
/** The text an expression comes to, or what went wrong. */
const value = (expression: string, script = '') => {
  const { nodes, issues } = open(`<script>\n${script}\n</script>\n<Text>{String(${expression})}</Text>`).draw()
  return nodes.flatMap((n) => n ?? [])[0]?.props.text ?? `! ${issues[0]}`
}
const find = (nodes: UINode[], component: string): UINode => {
  for (const node of nodes) {
    if (node.component === component) return node
    for (const prop of Object.values(node.props)) {
      if (!Array.isArray(prop) || typeof prop[0]?.component !== 'string') continue
      const found = find(prop as UINode[], component)
      if (found.component) return found
    }
  }
  return {} as UINode
}
const call = (node: UINode, name: string, ...args: unknown[]) => (node.props[name] as (...a: unknown[]) => void)(...args)

describe('drawing', () => {
  it('gives checked components, with defaults, and children where they belong', () => {
    expect(drawn('<Grid columns={3} bogus="1">\n  <Stat label="Cups" value={2} />\n  Some *text*\n</Grid>')).toEqual([
      {
        key: 'e0',
        component: 'Grid',
        props: {
          columns: 3,
          children: [
            { key: 'e0.children.1', component: 'Stat', props: { label: 'Cups', value: '2', tone: 'neutral' } },
            { key: 'e0.children.2:text', component: 'Text', props: { text: 'Some *text*', size: 'md', weight: 'regular', tone: 'default', align: 'start' } },
          ],
        },
      },
    ])
  })

  it('drops what the catalogue does not allow, and keeps the rest', () => {
    const { nodes, issues } = open('<Steps><Step title="A">One</Step><Card /><Step>No title</Step></Steps>').draw()
    expect((nodes[0]![0]!.props.items as UINode[]).map((n) => n.props.title)).toEqual(['A'])
    expect(issues).toHaveLength(2)
  })

  it('takes the indentation of the markup off Markdown', () => {
    expect(drawn('<Text>\n    One\n\n    - a\n      - b\n</Text>')[0]!.props.text).toBe('One\n\n- a\n  - b')
  })

  it('draws lists, conditions, fragments and components of its own', () => {
    const nodes = drawn(`<script>
const items = [{ name: 'Flour', g: 500 }, { name: 'Water', g: 320 }]
function Item({ name, g, children }) {
  return <><Stat label={name} value={\`\${g} g\`} />{children}</>
}
</script>
<Grid>
  {items.map((i) => <Item key={i.name} {...i} />)}
  {items.length > 5 && <Badge>Many</Badge>}
</Grid>`)
    const children = nodes[0]!.props.children as UINode[]
    expect(children.map((n) => [n.component, n.props.value])).toEqual([['Stat', '500 g'], ['Stat', '320 g']])
    expect(new Set(children.map((n) => n.key)).size).toBe(2)
  })

  it('draws svg, with its shapes only inside it', () => {
    const [svg] = drawn('<svg viewBox="0 0 10 10" label="A dot"><g stroke-width="2"><circle cx={5} cy="5" r="2" fill="info" /></g><Card /></svg>')
    expect((svg!.props.children as UINode[])[0]).toMatchObject({ component: 'g', props: { strokeWidth: '2' } })
    expect(svg!.props.children).toHaveLength(1)
  })

  it('takes data where one kind of component goes', () => {
    const [chart] = drawn('<Chart kind="bar" labels={["a", "b", "c"]} series={[{ name: "x", values: [1, 2, 3] }]} />')
    expect(chart!.props.series).toMatchObject([{ component: 'Series', props: { name: 'x', values: [1, 2, 3] } }])
  })

  it('tells nothing to show from what cannot be shown', () => {
    const { nodes } = open('<script>\nconst done = false\n</script>\n{done && <Text>x</Text>}\n<Text />\n').draw()
    expect(nodes).toEqual([null, [], null])
  })

  it('leaves a part that fails out, and draws the others', () => {
    const { nodes, issues } = open('<Text>{missing.name}</Text>\n<Text>Fine</Text>').draw()
    expect(nodes.map((n) => n?.length ?? null)).toEqual([null, 1])
    expect(issues[0]).toContain('missing is not defined')
  })
})

describe('state', () => {
  const counter = '<script>\nconst [n, setN] = useState(1)\n</script>\n<Box>\n<Text>{n * 2}</Text>\n<Button onClick={() => setN(n + 1)}>More</Button>\n<Slider value={n} onChange={setN} />\n</Box>'

  it('is changed by handlers, and draws again', () => {
    const page = open(counter)
    let renders = 0
    page.runtime.subscribe(() => renders++)
    call(find(page.nodes(), 'Button'), 'onClick')
    expect(find(page.nodes(), 'Text').props.text).toBe('4')
    call(find(page.nodes(), 'Slider'), 'onChange', 7)
    expect(find(page.nodes(), 'Text').props.text).toBe('14')
    expect(renders).toBe(2)
  })

  it('survives more of the answer arriving', () => {
    const page = open(counter)
    page.nodes()
    call(find(page.nodes(), 'Slider'), 'onChange', 9)
    page.write(`${counter}\n\nAnd <b>so</b> on.\n\n<Card title="${'x'}`, true)
    expect(find(page.nodes(), 'Slider').props.value).toBe(9)
  })

  it('applies updates in turn, and reads an event the way React code does', () => {
    const page = open(`<script>
const [n, setN] = useState(0)
const twice = () => { setN((x) => x + 1); setN((x) => x + 1) }
</script>
<Box><Text>{n}</Text><Button onClick={twice}>Go</Button><Slider value={n} onChange={(e) => setN(Number(e.target.value))} /></Box>`)
    call(find(page.nodes(), 'Button'), 'onClick')
    expect(find(page.nodes(), 'Text').props.text).toBe('2')
    call(find(page.nodes(), 'Slider'), 'onChange', 5)
    expect(find(page.nodes(), 'Text').props.text).toBe('5')
  })

  it('belongs to each use of a component', () => {
    const page = open('<script>\nfunction C() { const [n, set] = useState(0); return <Button onClick={() => set(n + 1)}>{n}</Button> }\n</script>\n<Row><C /><C /></Row>')
    const buttons = () => page.nodes()[0]!.props.children as UINode[]
    call(buttons()[1]!, 'onClick')
    expect(buttons().map((b) => b.props.label)).toEqual(['0', '1'])
  })

  it('is not changed while drawing', () => {
    expect(drawn('<script>\nconst [n, setN] = useState(1)\nsetN(n + 1)\n</script>\n<Text>{n}</Text>')[0]!.props.text).toBe('1')
  })
})

describe('sendMessage', () => {
  const text = '<script>\nconst [n, setN] = useState(3)\n</script>\n<Box><Button onClick={() => sendMessage(`Plan for ${n}`)}>Plan</Button><Slider value={n} onChange={() => sendMessage("no")} /></Box>'

  it('goes only from a press, and only while the page takes one', () => {
    const page = open(text)
    const sent: string[] = []
    call(find(page.nodes(), 'Button'), 'onClick')
    page.runtime.connect((message) => void sent.push(message))
    call(find(page.nodes(), 'Slider'), 'onChange', 4)
    call(find(page.nodes(), 'Button'), 'onClick')
    expect(sent).toEqual(['Plan for 3'])
    expect(find(page.nodes(), 'Button').props.sends).toBe(true)
  })

  it('does not go while drawing', () => {
    const page = open('<script>\nsendMessage("hi")\n</script>\n<Text>x</Text>')
    const sent: string[] = []
    page.runtime.connect((message) => void sent.push(message))
    page.nodes()
    expect(sent).toEqual([])
  })
})

describe('the language', () => {
  it.each([
    ['[3, 1, 2].sort((a, b) => a - b).join("-")', '1-2-3'],
    ['(1234.5).toLocaleString("en-US", { minimumFractionDigits: 2 })', '1,234.50'],
    ['Math.max(...[1, 5, 3]) + Math.round(2.4)', '7'],
    ['Object.entries({ a: 1, b: 2 }).map(([k, v]) => k + v).join()', 'a1,b2'],
    ['Array.from({ length: 3 }, (_, i) => i * i).join()', '0,1,4'],
    ['JSON.stringify({ a: [1, { b: null }] })', '{"a":[1,{"b":null}]}'],
    ['JSON.parse(\'{"a":{"b":4}}\').a.b', '4'],
    ['new Date(2026, 0, 31).getDate()', '31'],
    ['[..."abc"].reverse().join("")', 'cba'],
    ['({ a: { b: 1 } }).x?.y.z ?? "none"', 'none'],
    ['new Set([1, 1, 2]).size', '2'],
    ['new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(3)', '$3.00'],
    ['typeof nothing', 'undefined'],
  ])('%s', (expression, expected) => expect(value(expression)).toBe(expected))

  it('runs loops, switches, closures and destructuring', () => {
    const script = `
      const fns = []
      for (let i = 0; i < 3; i++) { if (i === 1) continue; fns.push(() => i) }
      const kind = (x) => { switch (x) { case 1: return 'one'; case 2: default: return 'many' } }
      const { a, ...rest } = { a: 1, b: 2, c: 3 }
      let total = 0
      for (const [k, v] of Object.entries(rest)) total += v
      while (true) { total++; if (total > 9) break }
      let safe; try { null.x } catch (e) { safe = 'caught' }
      const out = [fns.map((f) => f()).join(), kind(1), kind(5), total, safe, later()].join(' ')
      function later() { return 'hoisted' }`
    expect(value('out', script)).toBe('0,2 one many 10 caught hoisted')
  })
})

describe('isolation', () => {
  it.each([
    'fetch', 'window', 'document', 'globalThis', 'process', 'eval', 'Function', 'localStorage', 'setTimeout', 'WebSocket', 'import.meta',
  ])('has no %s', (name) => {
    expect(value(name)).toMatch(/^! /)
  })

  it.each([
    '"x".constructor', '[].constructor', '(5).constructor', '({}).constructor', '(() => 1).constructor', 'Math.constructor', 'Math.max.constructor',
    '({}).__proto__', '[].__proto__', 'useState.constructor', 'new Date().constructor', 'new Map().constructor', '<Text>x</Text>.constructor',
    'Math.max.call', 'JSON.parse(\'{"__proto__":{"x":1}}\').x',
  ])('%s leads nowhere', (expression) => expect(value(expression)).toBe('undefined'))

  it('leaves the host as it was', () => {
    value('1', 'const o = {}; o["__proto__"] = { polluted: 1 }; o.constructor = 2; Object.assign(o, JSON.parse(\'{"__proto__":{"polluted":1}}\'))')
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  it.each([
    ['a loop without end', 'while (true) {}'],
    ['recursion without end', 'function f() { return f() }\nf()'],
    ['text that doubles', 'let s = "x"; for (;;) s += s'],
    ['a list that grows', 'const a = []; for (;;) a.push(...Array(1000))'],
    ['lists in lists', 'const a = []; for (;;) a.push(Array(90000))'],
    ['a list in itself', 'const a = []; a.push(a, a); JSON.stringify(a)'],
    ['a matcher', '/(a+)+$/.test("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaab")'],
  ])('stops %s', (_, script) => {
    const started = performance.now()
    const { issues } = open(`<script>\n${script}\n</script>\n<Text>x</Text>`).draw()
    expect(issues).toHaveLength(1)
    expect(performance.now() - started).toBeLessThan(1500)
  })

  it('stops a component that draws itself', () => {
    expect(open('<script>\nconst Loop = () => <Box><Loop /></Box>\n</script>\n<Loop />').draw().issues.length).toBeGreaterThan(0)
  })
})

describe('streaming', () => {
  const answer = `Baking for more people changes every amount.

<script>
const [n, setN] = useState(7)
const base = { flour: 500, water: 320 } // for 3
const scale = (g) => Math.round((g * n) / 3)
</script>

<Card title="Bagels" badge={<Badge tone="info">{n}</Badge>}>
  <Slider label="How many" value={n} onChange={setN} min={1} max={24} />
  <Grid columns={2}>
    {Object.entries(base).map(([name, g]) => <Stat key={name} label={name} value={\`\${scale(g)} g\`} />)}
  </Grid>
  <Text>That's **{n}** bagels, $\\frac{n}{3}$ times the recipe.</Text>
</Card>

1. Mix.

<svg viewBox="0 0 100 20" label="Bar"><rect x="0" y="0" width={n * 4} height="20" fill="series1" /></svg>

Done.
`

  it('never fails, nor shows half a tag, at any point on the way', () => {
    const page = open('')
    for (let i = 1; i <= answer.length; i++) {
      page.write(answer.slice(0, i), true)
      const { issues } = page.draw()
      expect(issues, answer.slice(Math.max(0, i - 40), i)).toEqual([])
      for (const piece of compileAnswer(answer.slice(0, i), true)) {
        if (piece.kind === 'markdown') expect(piece.text).not.toMatch(/^\s*<|script/m)
      }
    }
  })

  it('keeps the keys of what is drawn', () => {
    const page = open('')
    const keys = (end: string) => {
      page.write(answer.slice(0, answer.indexOf(end)), true)
      return (page.nodes()[0]!.props.children as UINode[]).map((n) => n.key)
    }
    const early = keys('<Grid')
    expect(keys('</Card>').slice(0, early.length)).toEqual(early)
  })
})
