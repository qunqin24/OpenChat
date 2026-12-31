import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { Script } from 'node:vm'

import { pdfPage, wordPage } from './file-pages.ts'

const look = { nonce: 'n0nce', background: '#fff' }
const scripts = (html) => [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)].map((m) => ({ attributes: m[1], code: m[2] }))

describe('the file pages', () => {
  const pages = [pdfPage(look, { pdf: 'var pdf', worker: 'var worker' }), wordPage(look, { jszip: 'var zip', docx: 'var docx' })]

  it('allow no script but their own, and no network', () => {
    for (const html of pages) {
      assert.match(html, /default-src 'none'; script-src 'nonce-n0nce'/)
      assert.doesNotMatch(html, /https?:/)
      for (const { attributes } of scripts(html)) assert.match(attributes, /nonce="n0nce"/)
    }
  })
  it('carry scripts that parse', () => {
    for (const html of pages) for (const { code } of scripts(html)) new Script(code)
  })
})
