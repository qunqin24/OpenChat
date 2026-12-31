import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { answerWords } from './answer-words.ts'

describe('answerWords', () => {
  it('drops the marks and keeps the lines', () => {
    assert.equal(answerWords('## Title\n\n- **one** and *two*\n> [said](https://x.test) `it`'), 'Title\n\n• one and two\nsaid it')
    assert.equal(answerWords('| a | b |\n| --- | --- |\n| 1 | 2 |'), 'a  b\n1  2')
  })

  it('leaves code as written, closed or not', () => {
    assert.equal(answerWords('Run:\n```sh\nls **/*.ts\n```\ndone'), 'Run:\nls **/*.ts\n\ndone')
    assert.equal(answerWords('```\na_b * c * d'), 'a_b * c * d')
  })

  it('does not take a multiplication for emphasis', () => {
    assert.equal(answerWords('2*3*4 and snake_case'), '2*3*4 and snake_case')
  })
})
