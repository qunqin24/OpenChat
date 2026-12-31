// Copies what draws a PDF or a Word file into the app as modules that export
// their source as strings (src/vendor/{pdf,docx}.gen.js, not checked in): the
// file page runs them inside a WebView that reaches no network. The libraries
// are the web app's, resolved from apps/web so both draw with one version.
// Run on install, after vendor-mermaid.mjs.
import { createRequire } from 'node:module'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const out = join(here, '..', 'src', 'vendor')
const web = createRequire(join(here, '..', '..', 'web', 'package.json'))

// Each goes inline in a <script>: a sequence that would end it early must not slip through.
function script(path) {
  const source = readFileSync(path, 'utf8')
  if (/<\/?script/i.test(source)) throw new Error(`${path} contains "<script" or "</script"; it cannot be inlined`)
  return source
}

const files = (folder, pattern) =>
  Object.fromEntries(
    readdirSync(folder)
      .filter((name) => pattern.test(name))
      .map((name) => [name, readFileSync(join(folder, name)).toString('base64')]),
  )

const version = (root) => JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version

function write(name, from, value) {
  mkdirSync(out, { recursive: true })
  const source = `// GENERATED from ${from} by scripts/vendor-file-views.mjs. DO NOT EDIT.\nmodule.exports = ${JSON.stringify(value)}\n`
  writeFileSync(join(out, `${name}.gen.js`), source)
  console.log(`vendored ${from} (${Math.round(source.length / 1024)} KB)`)
}

// An install of the app alone has no apps/web packages: the page then says it
// cannot preview the file and offers to open it elsewhere.
function vendor(name, build) {
  try {
    build()
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error
    console.warn(`${name} preview left out: ${error.message.split('\n')[0]}`)
    write(name, 'nothing', null)
  }
}

vendor('pdf', () => {
  // The legacy build: a phone's WebView is often older than the newest browsers.
  const entry = web.resolve('pdfjs-dist/legacy/build/pdf.min.mjs')
  const root = join(dirname(entry), '..', '..')
  write('pdf', `pdfjs-dist@${version(root)}`, {
    pdf: script(entry),
    worker: script(join(dirname(entry), 'pdf.worker.min.mjs')),
    // Character maps, for CJK text whose font is not in the file; the decoders for scanned pages.
    cmaps: files(join(root, 'cmaps'), /\.bcmap$/),
    wasm: files(join(root, 'wasm'), /^(openjpeg|jbig2)\.wasm$/),
  })
})

vendor('docx', () => {
  const entry = web.resolve('docx-preview')
  const root = join(dirname(entry), '..')
  const jszip = createRequire(entry).resolve('jszip/dist/jszip.min.js')
  write('docx', `docx-preview@${version(root)}`, {
    jszip: script(jszip),
    docx: script(join(root, 'dist', 'docx-preview.min.js')),
  })
})
