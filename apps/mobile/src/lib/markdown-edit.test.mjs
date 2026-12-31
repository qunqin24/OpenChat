import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { canRedo, canUndo, noHistory, record, redo, undo } from './edit-history.ts'
import { toggleBlock, toggleInline, toggleLink } from './markdown-edit.ts'

// «…» marks a selection, | a caret.
function read(marked) {
  const at = marked.indexOf('|')
  if (at >= 0) return { text: marked.replace('|', ''), start: at, end: at }
  const start = marked.indexOf('«')
  const end = marked.indexOf('»') - 1
  return { text: marked.replace('«', '').replace('»', ''), start, end }
}
const show = ({ text, start, end }) =>
  start === end ? `${text.slice(0, start)}|${text.slice(start)}` : `${text.slice(0, start)}«${text.slice(start, end)}»${text.slice(end)}`
const check = (change, from, to) => assert.equal(show(change(read(from))), to)

const bold = (edit) => toggleInline(edit, '**')
const italic = (edit) => toggleInline(edit, '*')
const block = (kind) => (edit) => toggleBlock(edit, kind)

describe('bold and italic', () => {
  it('wraps and unwraps a selection, spaces left outside', () => {
    check(bold, 'a «word » b', 'a **«word»**  b')
    check(bold, 'a **«word»** b', 'a «word» b')
    check(bold, 'a «**word**» b', 'a «word» b')
  })
  it('nests one in the other and takes off only its own', () => {
    check(italic, '**«w»**', '***«w»***')
    check(bold, '***«w»***', '*«w»*')
    check(italic, '***«w»***', '**«w»**')
    check(italic, '**«w»**', '***«w»***')
  })
  it('goes line by line, past blank lines and line markers', () => {
    check(bold, '«- one\n\n- two»', '- **«one**\n\n- **two»**')
    check(bold, '- **«one**\n\n- **two»**', '- «one\n\n- two»')
    check(italic, '* «item»', '* *«item»*')
  })
  it('bolds the rest when only part is', () => {
    check(bold, '«**one**\ntwo»', '**«one**\n**two»**')
  })
  it('takes the word at a caret', () => {
    check(bold, 'say he|llo now', 'say **he|llo** now')
    check(bold, 'say **he|llo** now', 'say he|llo now')
  })
  it('opens an empty pair elsewhere, and takes it back', () => {
    check(bold, 'a | b', 'a **|** b')
    check(bold, 'a **|** b', 'a | b')
    check(italic, '**|**', '***|***')
    check(bold, '中|文', '中**|**文')
  })
})

describe('blocks', () => {
  it('toggles a heading and replaces another level or a list', () => {
    check(block('h2'), 'Ti|tle', '## Ti|tle')
    check(block('h2'), '## Ti|tle', 'Ti|tle')
    check(block('h1'), '## Ti|tle', '# Ti|tle')
    check(block('h1'), '- it|em', '# it|em')
  })
  it('starts a list on an empty line with the caret after the marker', () => {
    check(block('bullet'), 'a\n|', 'a\n- |')
    check(block('ordered'), '|', '1. |')
  })
  it('lists several lines, numbering by level', () => {
    check(block('ordered'), '«one\n  in\n\ntwo»', '«1. one\n  1. in\n\n2. two»')
    check(block('bullet'), '«1. one\n2. two»', '«- one\n- two»')
    check(block('bullet'), '«- one\n- two»', '«one\ntwo»')
  })
  it('leaves out a line the selection only reaches the start of', () => {
    check(block('bullet'), '«one\n»two', '«- one\n»two')
  })
  it('quotes around what a line is, and unquotes one level', () => {
    check(block('quote'), '«- a\n\nb»', '«> - a\n>\n> b»')
    check(block('quote'), '«> - a\n>\n> b»', '«- a\n\nb»')
    check(block('quote'), '> > d|eep', '> d|eep')
    check(block('h2'), '> t|', '> ## t|')
    check(block('quote'), '|', '> |')
  })
})

describe('link', () => {
  it('asks for the address after words, for words around an address', () => {
    check(toggleLink, 'see «docs» now', 'see [docs](|) now')
    check(toggleLink, '«https://a.example»', '[|](https://a.example)')
    check(toggleLink, 'a |', 'a [|]()')
  })
  it('takes a link away and keeps its words', () => {
    check(toggleLink, 'see [do|cs](https://a.example) now', 'see «docs» now')
  })
  it('does nothing across lines', () => {
    check(toggleLink, '«a\nb»', '«a\nb»')
  })
})

describe('history', () => {
  const step = (text) => ({ text, start: text.length, end: text.length })
  it('runs typing together and keeps the bar’s changes apart', () => {
    let h = record(noHistory, step(''), 'a', 1000, true)
    h = record(h, step('a'), 'ab', 1100, true)
    h = record(h, step('ab'), '**ab**', 1200, false)
    const back = undo(h, step('**ab**'))
    assert.equal(back.step.text, 'ab')
    assert.equal(undo(back.history, step('ab')).step.text, '')
    assert.equal(redo(back.history, step('ab')).step.text, '**ab**')
  })
  it('is void once another writer has changed the text', () => {
    const h = record(noHistory, step(''), 'a', 0, true)
    assert.equal(canUndo(h, 'something else'), false)
    assert.equal(canRedo(h, 'a'), false)
    assert.equal(record(h, step('new'), 'new!', 5000, true).past.length, 1)
  })
})
