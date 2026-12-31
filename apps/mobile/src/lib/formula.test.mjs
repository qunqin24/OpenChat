import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { markdown, withoutOpenFormula } from './emphasis.ts'
import { typeset } from './tex.ts'

const blocks = (text) => markdown.lexer(text).filter((token) => token.type !== 'space').map((token) => [token.type, token.text])
const inline = (text) => markdown.lexer(text)[0].tokens.map((token) => [token.type, token.text])

describe('formulas in Markdown', () => {
  it('takes one among words as part of the line', () => {
    assert.deepEqual(inline('如果是 $$2 \\times 3$$，**对**'), [['text', '如果是 '], ['formula', '2 \\times 3'], ['text', '，'], ['strong', '对']])
  })
  it('takes one alone on its line, or with the dollars on theirs, as a display formula', () => {
    assert.deepEqual(blocks('$$x = 1$$'), [['display-formula', 'x = 1']])
    assert.deepEqual(blocks('前面\n$$\na_1 \\\\\nb_2\n$$\n后面'), [['paragraph', '前面'], ['display-formula', 'a_1 \\\\\nb_2'], ['paragraph', '后面']])
  })
  it('keeps a line that only starts with one in its paragraph', () => {
    assert.deepEqual(blocks('甲\n$$x$$ 是未知数'), [['paragraph', '甲\n$$x$$ 是未知数']])
  })
  it('finds them in lists', () => {
    const item = markdown.lexer('- 设 $$x$$\n\n  $$y$$')[0].items[0]
    assert.deepEqual(item.tokens.filter((t) => t.type !== 'space').map((t) => t.type), ['paragraph', 'display-formula'])
  })
  it('leaves code and lone dollars alone', () => {
    assert.deepEqual(inline('`$$x$$` 花了 $$'), [['codespan', '$$x$$'], ['text', ' 花了 $$']])
    assert.deepEqual(blocks('```\n$$x$$\n```'), [['code', '$$x$$']])
  })
})

describe('withoutOpenFormula', () => {
  it('holds back a formula still being written', () => {
    assert.equal(withoutOpenFormula('是 $$x$$ 和 $$\\fra'), '是 $$x$$ 和 ')
    assert.equal(withoutOpenFormula('是 $$x$$ 和'), '是 $$x$$ 和')
  })
  it('gives up on dollars no formula follows', () => {
    assert.equal(withoutOpenFormula('写作 $$ 即可。\n\n下一段'), '写作 $$ 即可。\n\n下一段')
    assert.equal(withoutOpenFormula('```sh\necho $$'), '```sh\necho $$')
  })
})

describe('typeset', () => {
  it('draws what answers write', () => {
    for (const tex of ['2 \\times 多少 = 3', '\\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}', '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}', '\\begin{aligned} x &= 1 \\\\ y &= 2 \\end{aligned}', '\\begin{cases} 1 & x > 0 \\\\ 0 & \\text{其他} \\end{cases}', 'E = mc^2 \\tag{1}', '\\mathbb{R}^n \\to \\mathcal{L}', '\\color{red}{x}', '\\boldsymbol{\\beta}']) {
      const formula = typeset(tex, true)
      assert.ok(formula && formula.width > 0 && formula.above > 0, tex)
    }
  })
  it('says a formula hangs below its line', () => {
    assert.ok(typeset('\\frac{1}{2}', false).below > 0.2)
  })
  it('gives up on what is not TeX', () => {
    assert.equal(typeset('\\frac{1', false), null)
    assert.equal(typeset('\\nosuchthing', false), null)
  })
  it('opens no links', () => {
    assert.equal(typeset('\\href{https://example.com}{x}', false), null)
  })
})
