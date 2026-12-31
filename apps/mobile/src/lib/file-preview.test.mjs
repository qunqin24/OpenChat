import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { chunkText, documentExport, previewKind, safeFilename } from './file-preview.ts'

describe('previewKind', () => {
  it('tells the kinds apart by type, and a text file by its name', () => {
    assert.equal(previewKind('application/pdf', 'a'), 'pdf')
    assert.equal(previewKind('application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'a.docx'), 'word')
    assert.equal(previewKind('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'a.xlsx'), 'sheet')
    assert.equal(previewKind('text/plain', 'a.TSV'), 'sheet')
    assert.equal(previewKind('text/plain', 'a.md'), 'markdown')
    assert.equal(previewKind('text/plain', 'a.py'), 'text')
    assert.equal(previewKind('image/png', 'a.png'), 'image')
    assert.equal(previewKind('application/zip', 'a.zip'), 'none')
  })
})

describe('safeFilename', () => {
  it('keeps any script, drops what a path cannot hold', () => {
    assert.equal(safeFilename('季度/报告?.pdf'), '季度 报告.pdf')
    assert.equal(safeFilename('../..'), 'file')
  })
  it('cuts a long name and keeps its extension', () => {
    const name = safeFilename(`${'长'.repeat(200)}.docx`)
    assert.equal([...name].length, 65)
    assert.ok(name.endsWith('.docx'))
  })
})

describe('documentExport', () => {
  it('writes what the web downloads', () => {
    assert.deepEqual(documentExport('周报', '正文'), { name: '周报.md', text: '# 周报\n\n正文\n' })
    assert.equal(documentExport('  ', '').name, 'document.md')
  })
})

describe('chunkText', () => {
  it('splits at line ends and loses nothing', () => {
    const text = Array.from({ length: 100 }, (_, i) => `line ${i}`).join('\n') + '\n\nend'
    const chunks = chunkText(text, 60)
    assert.ok(chunks.length > 5 && chunks.every((c) => c.length <= 60))
    assert.equal(chunks.join('\n'), text)
  })
  it('cuts a line longer than a piece, between characters', () => {
    const chunks = chunkText('a'.repeat(9) + '😀'.repeat(3), 10)
    assert.equal(chunks.join(''), 'a'.repeat(9) + '😀'.repeat(3))
    assert.equal(chunks[0], 'a'.repeat(9))
  })
})
