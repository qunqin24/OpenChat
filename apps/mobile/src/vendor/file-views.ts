/**
 * What draws a PDF or a Word file inside the file page's WebView
 * (components/chat/FileWebView.tsx), as text: pdf.js and docx-preview, the web
 * app's versions, written on install by scripts/vendor-file-views.mjs and not
 * checked in. Each is required only when such a file is first opened; null
 * where the install had no web packages to take it from.
 */
export interface PdfSources {
  pdf: string
  worker: string
  /** Base64, by file name; handed to the page only when pdf.js asks for one. */
  cmaps: Record<string, string>
  wasm: Record<string, string>
}

export interface DocxSources {
  jszip: string
  docx: string
}

export function pdfSources(): PdfSources | null {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('./pdf.gen.js') as PdfSources | null
}

export function docxSources(): DocxSources | null {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('./docx.gen.js') as DocxSources | null
}
