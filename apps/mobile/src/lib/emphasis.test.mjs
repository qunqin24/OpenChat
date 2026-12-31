import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { markdown } from './emphasis.ts'

const inline = (text) => markdown.lexer(text)[0].tokens.map((token) => [token.type, token.raw])

describe('bold beside Chinese text', () => {
  it('closes after a full stop with words following', () => {
    assert.deepEqual(inline('说法是：**甲参与了。**不过'), [['text', '说法是：'], ['strong', '**甲参与了。**'], ['text', '不过']])
  })
  it('opens before a quotation mark with words ahead', () => {
    assert.deepEqual(inline('墙**“引用”**是'), [['text', '墙'], ['strong', '**“引用”**'], ['text', '是']])
  })
  it('closes after a wide mark with a Latin word following', () => {
    assert.deepEqual(inline('**代码遭窃。**Google表示'), [['strong', '**代码遭窃。**'], ['text', 'Google表示']])
    assert.deepEqual(inline('**a.** b').map(([type]) => type), ['strong', 'text'])
  })
  it('takes the nearest closing pair', () => {
    assert.deepEqual(inline('**甲。**乙，**丙**丁').map(([type]) => type), ['strong', 'text', 'strong', 'text'])
  })
  it('keeps what is inside', () => {
    const strong = markdown.lexer('**用 `a**b` 吧。**好')[0].tokens[0]
    assert.deepEqual(strong.tokens.map((token) => token.type), ['text', 'codespan', 'text'])
  })
  it('leaves everything else to the parser', () => {
    assert.deepEqual(inline('a **b** c').map(([type]) => type), ['text', 'strong', 'text'])
    assert.deepEqual(inline('2 ** 3 ** 4').map(([type]) => type), ['text'])
    assert.deepEqual(inline('**没有写完。').map(([type]) => type), ['text'])
  })
})
