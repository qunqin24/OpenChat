import { describe, expect, it } from 'vitest'

import { compileAnswer, type Piece } from './compile'

const kinds = (text: string, streaming = false) => compileAnswer(text, streaming).map((p) => p.kind)
const markdown = (pieces: Piece[]) => pieces.flatMap((p) => (p.kind === 'markdown' ? [p.text] : []))
const code = (text: string, streaming = false) => {
  const piece = compileAnswer(text, streaming).find((p) => p.kind === 'element')
  return piece?.kind === 'element' ? piece.code : undefined
}

describe('compileAnswer', () => {
  it('leaves an answer without components as one piece of Markdown', () => {
    const text = '# Title\n\nIf a < b, then $x_{1}$ and `<Card>`.\n\n<b>bold</b>\n'
    expect(compileAnswer(text, false)).toEqual([{ kind: 'markdown', text }])
  })

  it('cuts prose, scripts and elements apart, in order', () => {
    const text = 'Before\n\n<script>\nconst [n, setN] = useState(1)\n</script>\n\n<Text>{n}</Text>\n\nAfter'
    expect(kinds(text)).toEqual(['markdown', 'script', 'element', 'markdown'])
  })

  it('takes nothing out of a code sample', () => {
    const text = 'Use it so:\n\n```jsx\n<Card title="x">\n<script>no()</script>\n</Card>\n```\n\nDone'
    expect(compileAnswer(text, false)).toEqual([{ kind: 'markdown', text }])
  })

  it('leaves a component it does not know, and one named in a sentence, as text', () => {
    expect(kinds('<Widget a="1" />\n')).toEqual(['markdown'])
    expect(kinds('Next.js has an <Image> component.\n')).toEqual(['markdown'])
    expect(kinds('<circle r="3" />\n')).toEqual(['markdown'])
  })

  it('does not let a component that holds nothing swallow the answer', () => {
    expect(kinds('<Divider>\n\nThe rest of the answer.')).toEqual(['element', 'markdown'])
    expect(code('<Divider></Divider>')).toBe('$h("Divider",{},[])')
  })

  it('writes attributes, expressions and text as JavaScript', () => {
    expect(code('<Slider value={n} stroke-width="2" disabled label=\'a &amp; b\' />')).toBe(
      '$h("Slider",{"value":(n),"strokeWidth":"2","disabled":true,"label":"a & b"},[])',
    )
    expect(code('<Text>${n * 2} raised</Text>')).toBe('$h("Text",{},["$",(n * 2)," raised"])')
  })

  it('reads JSX inside expressions, apostrophes and all', () => {
    expect(code(`<Row>{items.map((i) => <Badge tone="info">it's {i}</Badge>)}</Row>`)).toBe(
      `$h("Row",{},[(items.map((i) => $h("Badge",{"tone":"info"},["it's ",(i)])))])`,
    )
    expect(code('<Text>{a < b ? 1 : 2}</Text>')).toBe('$h("Text",{},[(a < b ? 1 : 2)])')
  })

  it('leaves the braces of TeX and code alone', () => {
    const text = String.raw`$\frac{a}{b} + x_{1}^{2}$ and ` + '`{x}`'
    expect(code(`<Text>${text}</Text>`)).toBe(`$h("Text",{},[${JSON.stringify(text)}])`)
  })

  it('keeps HTML and comparisons in text as text', () => {
    expect(code('<Text>a < b<br/>c</Text>')).toBe('$h("Text",{},["a < b<br/>c"])')
  })

  it('takes an expression on a line of its own, once there is a script', () => {
    const text = '{a && <Text>x</Text>}\n'
    expect(kinds(text)).toEqual(['markdown'])
    expect(kinds('<script>\nconst a = 1\n</script>\n' + text)).toEqual(['script', 'element'])
    expect(kinds('<script>\nconst a = 1\n</script>\n{a && <Te', true)).toEqual(['script'])
  })

  it('knows the components a script defines', () => {
    const text = '<script>\nfunction Bagel({ n }) { return <Text>{n}</Text> }\n</script>\n<Bagel n={3} />'
    expect(kinds(text)).toEqual(['script', 'element'])
    expect(code(text)).toBe('$h(Bagel,{"n":(3)},[])')
  })
})

describe('compileAnswer while streaming', () => {
  it('draws an element from its opening tag on, closing what is open', () => {
    const [piece] = compileAnswer('<Card title="A">\n  <Text>Hel', true)
    expect(piece).toMatchObject({ kind: 'element', complete: false, code: '$h("Card",{"title":"A"},["\\n  ",$h("Text",{},["Hel"])])' })
  })

  it('waits for a tag, an expression and a script to be whole', () => {
    expect(compileAnswer('<Card title="A', true)).toEqual([{ kind: 'element', code: null, source: '<Card title="A', complete: false }])
    expect(code('<Text>Total {n * ', true)).toBe('$h("Text",{},["Total "])')
    expect(kinds('Hi\n\n<script>\nconst a = ', true)).toEqual(['markdown'])
  })

  it('holds back a line that may become a tag, and no other', () => {
    expect(markdown(compileAnswer('Hi\n<Ca', true))).toEqual(['Hi\n'])
    expect(markdown(compileAnswer('Hi\n<scr', true))).toEqual(['Hi\n'])
    // <Step may yet be <Steps.
    expect(kinds('Hi\n<Step', true)).toEqual(['markdown'])
    expect(markdown(compileAnswer('Hi\n<zzz', true))).toEqual(['Hi\n<zzz'])
  })
})

describe('blocks in the older language', () => {
  const fence = (body: string) => '```openchat-ui\n' + body + '```\n'

  it('are pieces of their own, between the prose around them', () => {
    expect(compileAnswer('Before\n' + fence('root = Text("x")\n') + 'After', false)).toEqual([
      { kind: 'markdown', text: 'Before\n' },
      { kind: 'ui', source: 'root = Text("x")\n', complete: true },
      { kind: 'markdown', text: '\nAfter' },
    ])
  })

  it('are dropped when empty, and kept while being written', () => {
    expect(kinds('Intro\n' + fence('') + 'Table')).toEqual(['markdown', 'markdown'])
    expect(compileAnswer('Intro\n```openchat-ui\n', true).at(-1)).toEqual({ kind: 'ui', source: '', complete: false })
  })

  it('may hold the new language', () => {
    expect(kinds(fence('<Text>Hi</Text>\n'))).toEqual(['element'])
  })
})
