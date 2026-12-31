/**
 * An answer's Markdown as the words it reads as, line for line, to select a
 * passage from (components/chat/AskSheet). Code is left as written.
 */
export function answerWords(markdown: string): string {
  return markdown
    .split(/(^[ \t]*```[^\n]*\n[\s\S]*?(?:^[ \t]*```[ \t]*$|(?![\s\S])))/m)
    .map((piece, i) => (i % 2 ? piece.replace(/^[ \t]*```[^\n]*\n?/gm, '') : prose(piece)))
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

const prose = (text: string) =>
  text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^[ \t]*\|?[ \t]*:?-{3,}[-:| \t]*$\n?/gm, '')
    .replace(/^[ \t]*\|(.*)\|[ \t]*$/gm, (_row, cells: string) => cells.split('|').map((cell) => cell.trim()).join('  '))
    .replace(/^[ \t]{0,3}(#{1,6}[ \t]+|>[ \t]?)/gm, '')
    .replace(/^([ \t]*)[-*+][ \t]+/gm, '$1• ')
    .replace(/(\*\*|~~|`)/g, '')
    .replace(/(^|[^\w*])\*(\S(?:[^*\n]*\S)?)\*(?![\w*])/g, '$1$2')
