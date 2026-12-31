// The pages a PDF or a Word file is drawn in, inside a WebView with no network:
// the policy below allows only the scripts carrying the page's nonce, so
// nothing a file brings along runs. The app hands the file's bytes over in
// base64 pieces (`__oc.chunk`), each asked for by the one before, and the page
// reports back with JSON messages (PageMessage).

export type PageMessage =
  | { type: 'ready' | 'rendered' }
  /** A piece has arrived: `received` bytes so far. */
  | { type: 'ack'; received: number }
  /** pdf.js wants one of its own data files (a character map, a decoder). */
  | { type: 'asset'; name: string }
  | { type: 'page'; n: number; total: number }
  | { type: 'failed'; reason?: 'locked' }

export interface PageLook {
  nonce: string
  background: string
}

/** What both pages share: taking the bytes in, and saying what happened. */
const BRIDGE = `
(() => {
  const post = (message) => window.ReactNativeWebView.postMessage(JSON.stringify(message))
  const decode = (text) => {
    const raw = atob(text)
    const bytes = new Uint8Array(raw.length)
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
    return bytes
  }
  let file = null
  let received = 0
  const waiting = {}
  window.__oc = {
    post,
    render: null,
    chunk(text, total) {
      file = file || new Uint8Array(total)
      const piece = decode(text)
      file.set(piece, received)
      received += piece.length
      post({ type: 'ack', received })
    },
    done() {
      const bytes = file
      file = null
      window.__oc.render(bytes).catch((error) => post({ type: 'failed', reason: error && error.name === 'PasswordException' ? 'locked' : undefined }))
    },
    want(name) {
      return new Promise((resolve, reject) => {
        ;(waiting[name] = waiting[name] || []).push({ resolve, reject })
        if (waiting[name].length === 1) post({ type: 'asset', name })
      })
    },
    asset(name, text) {
      for (const one of waiting[name] || []) {
        if (text === null) one.reject(new Error('no such asset'))
        else one.resolve(decode(text))
      }
      delete waiting[name]
    },
  }
  // A script this WebView cannot read would otherwise leave the page loading for ever.
  window.addEventListener('error', (event) => {
    if (!window.__oc.render && event.message) post({ type: 'failed' })
  })
})()
`

const PDF_MAIN = `
const oc = window.__oc
class Assets {
  async fetch({ filename }) {
    return oc.want(filename)
  }
}
oc.render = async (data) => {
  const task = pdfjsLib.getDocument({
    data,
    BinaryDataFactory: Assets,
    useWorkerFetch: false,
    cMapUrl: 'bundled/',
    cMapPacked: true,
    wasmUrl: 'bundled/',
    useSystemFonts: true,
  })
  const doc = await task.promise
  const first = (await doc.getPage(1)).getViewport({ scale: 1 })
  const root = document.getElementById('pages')
  const drawing = new Map()
  let shown = false

  const draw = async (box) => {
    if (drawing.has(box)) return
    const job = { task: null, dropped: false }
    drawing.set(box, job)
    try {
      const page = await doc.getPage(Number(box.dataset.n))
      if (job.dropped) return
      const base = page.getViewport({ scale: 1 })
      box.style.aspectRatio = base.width + ' / ' + base.height
      const css = box.clientWidth
      // Sharp enough to zoom into, and no canvas larger than a phone will give.
      const density = Math.min(window.devicePixelRatio || 1, 2.5, Math.sqrt(12e6 / (css * css * (base.height / base.width))))
      const viewport = page.getViewport({ scale: (css / base.width) * density })
      const canvas = document.createElement('canvas')
      canvas.width = Math.floor(viewport.width)
      canvas.height = Math.floor(viewport.height)
      job.task = page.render({ canvas, viewport })
      await job.task.promise
      if (job.dropped) return
      box.replaceChildren(canvas)
    } catch (error) {
      // Cancelled, or this page alone cannot be drawn: it stays blank.
    }
    if (!shown) {
      shown = true
      oc.post({ type: 'rendered' })
    }
  }
  // Pages far from view give their pixels back: a long file would not fit in memory.
  const drop = (box) => {
    const job = drawing.get(box)
    if (!job) return
    job.dropped = true
    if (job.task) job.task.cancel()
    for (const canvas of box.children) canvas.width = canvas.height = 0
    box.replaceChildren()
    drawing.delete(box)
  }
  const near = new IntersectionObserver((entries) => {
    for (const entry of entries) entry.isIntersecting ? draw(entry.target) : drop(entry.target)
  }, { rootMargin: '1200px 0px' })

  const boxes = []
  for (let n = 1; n <= doc.numPages; n++) {
    const box = document.createElement('div')
    box.className = 'page'
    box.dataset.n = String(n)
    box.style.aspectRatio = first.width + ' / ' + first.height
    root.appendChild(box)
    boxes.push(box)
  }
  boxes.forEach((box) => near.observe(box))

  let current = 0
  const report = () => {
    const middle = window.scrollY + window.innerHeight / 2
    let n = 1
    for (const box of boxes) {
      if (box.offsetTop > middle) break
      n = Number(box.dataset.n)
    }
    if (n === current) return
    current = n
    oc.post({ type: 'page', n, total: doc.numPages })
  }
  window.addEventListener('scroll', report, { passive: true })
  report()
}
oc.post({ type: 'ready' })
`

/** As the web's WordView: the same options, and the same tidying of what was drawn. */
const WORD_MAIN = `
const oc = window.__oc
oc.render = async (data) => {
  const pages = document.getElementById('pages')
  await docx.renderAsync(data, pages, document.getElementById('styles'), {
    inWrapper: true,
    breakPages: true,
    useBase64URL: true,
    renderComments: false,
    renderChanges: false,
    renderAltChunks: false,
  })
  for (const element of document.body.querySelectorAll('#pages script, iframe, frame, object, embed, form, base, meta, link')) element.remove()
  for (const link of pages.querySelectorAll('a[href]')) {
    if (!/^(https?:|mailto:|#)/i.test((link.getAttribute('href') || '').trim())) link.removeAttribute('href')
    link.removeAttribute('target')
  }
  // A file that says nothing of its page gets A4 with Word's margins.
  const sections = [...pages.querySelectorAll('section.docx')]
  for (const page of sections) {
    if (page.style.width) continue
    page.style.width = '794px'
    page.style.minHeight = '1123px'
    page.style.padding = '96px 120px'
  }
  const wrapper = pages.querySelector('.docx-wrapper')
  const fit = () => {
    if (!wrapper) return
    wrapper.style.zoom = '1'
    const widest = Math.max(1, ...sections.map((page) => page.offsetWidth))
    wrapper.style.zoom = String(Math.min(1, (document.documentElement.clientWidth - 16) / widest))
  }
  fit()
  window.addEventListener('resize', fit)
  oc.post({ type: 'rendered' })
}
oc.post({ type: 'ready' })
`

const STYLE = {
  pdf: '#pages{padding:8px}.page{background:#fff;margin:0 0 8px;box-shadow:0 1px 4px rgb(0 0 0/12%);overflow:hidden}.page canvas{display:block;width:100%;height:100%}',
  word: '#pages{padding:8px}.docx-wrapper{padding:0!important;background:transparent!important;align-items:flex-start!important}.docx-wrapper>section.docx{margin:0 auto 8px!important;box-shadow:0 1px 4px rgb(0 0 0/12%)!important}',
}

function page(kind: 'pdf' | 'word', { nonce, background }: PageLook, scripts: { code: string; module?: boolean }[]): string {
  const policy = `default-src 'none'; script-src 'nonce-${nonce}' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data: blob:; connect-src data: blob:`
  const tags = scripts.map(({ code, module }) => `<script${module ? ' type="module"' : ''} nonce="${nonce}">${code}</script>`).join('')
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=6">
<style>html,body{margin:0;background:${background}}${STYLE[kind]}</style>
</head><body><div id="styles"></div><div id="pages"></div>${tags}</body></html>`
}

// The library's scripts are inline: the vendoring script makes sure none can end its element early.
export const pdfPage = (look: PageLook, sources: { pdf: string; worker: string }) =>
  // With the worker's code on the page, pdf.js runs it there rather than in a worker of its own.
  page('pdf', look, [{ code: BRIDGE }, { code: sources.worker, module: true }, { code: sources.pdf, module: true }, { code: PDF_MAIN, module: true }])

export const wordPage = (look: PageLook, sources: { jszip: string; docx: string }) =>
  page('word', look, [{ code: BRIDGE }, { code: sources.jszip }, { code: sources.docx }, { code: WORD_MAIN }])
