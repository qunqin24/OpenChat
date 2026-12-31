import { DOCX_TYPE, PDF_TYPE, TEXT_TYPE, XLSX_TYPE } from '@openchat/chat-core/attachments'
import { isMarkdownFile } from '@openchat/chat-core/file-look'
import { delimiterOf } from '@openchat/chat-core/workbook'

/** How the file page shows a file. */
export type PreviewKind = 'pdf' | 'word' | 'sheet' | 'markdown' | 'text' | 'image' | 'none'

export function previewKind(contentType: string, filename: string): PreviewKind {
  if (contentType === PDF_TYPE) return 'pdf'
  if (contentType === DOCX_TYPE) return 'word'
  if (contentType === XLSX_TYPE) return 'sheet'
  if (contentType.startsWith('image/')) return 'image'
  if (contentType !== TEXT_TYPE) return 'none'
  if (delimiterOf(filename)) return 'sheet'
  return isMarkdownFile(filename) ? 'markdown' : 'text'
}

/** Past this a file is not drawn on the phone: a WebView holds it whole, more than once. */
export const PREVIEW_LIMIT = 40 << 20

/** A name as a file can be saved under, in whatever script it is written. */
export function safeFilename(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|#%\p{Cc}]+/gu, ' ').replace(/^[.\s]+/, '').trim()
  const dot = cleaned.lastIndexOf('.')
  const ext = dot > 0 && cleaned.length - dot <= 12 ? cleaned.slice(dot) : ''
  // A file system counts bytes: sixty characters of any script stay within it.
  return ([...cleaned.slice(0, cleaned.length - ext.length)].slice(0, 60).join('').trim() || 'file') + ext
}

/** A writing block as the web's download saves it: its title over its text, as Markdown. */
export function documentExport(title: string, content: string): { name: string; text: string } {
  const name = safeFilename(title.trim() || 'document')
  return { name: `${name}.md`, text: `# ${title}\n\n${content}\n` }
}

/**
 * A long text in pieces of whole lines, for a list that draws only the ones in
 * view. A line longer than a piece is cut.
 */
export function chunkText(text: string, size = 1500): string[] {
  const chunks: string[] = []
  let chunk = ''
  let lines = 0
  for (const line of text.split('\n')) {
    if (lines > 0 && chunk.length + 1 + line.length > size) {
      chunks.push(chunk)
      chunk = ''
      lines = 0
    }
    chunk = lines > 0 ? `${chunk}\n${line}` : line
    lines++
    while (chunk.length > size) {
      // Not through the middle of a character outside the basic plane.
      const cut = (chunk.codePointAt(size - 1) ?? 0) > 0xffff ? size - 1 : size
      chunks.push(chunk.slice(0, cut))
      chunk = chunk.slice(cut)
    }
  }
  if (lines > 0) chunks.push(chunk)
  return chunks
}
