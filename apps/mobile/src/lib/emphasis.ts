import { Marked } from 'marked'

/**
 * Bold written in Chinese, Japanese or Korean. CommonMark opens and closes
 * `**` by the spaces around it, which these languages do not write: in
 * "是：**甲参与了。**不过" the closing pair follows a full stop and is
 * followed by a letter, so by the letter of the rule it closes nothing and the
 * asterisks are printed. The web has remark plugins for it (@streamdown/cjk);
 * this is the same allowance for `marked`, and only where the rule fails:
 * anything else is left to the tokenizer it came with.
 */
const WIDE = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\ufe30-\ufe4f\uff00-\uffef]/
const MARK = /[\p{P}\p{S}]/u
/** `**`, words without a `**` of their own, and the next `**`. */
const STRONG = /^\*\*(?![\s*])((?:\\[\s\S]|`[^`\n]*`|\*(?!\*)|[^\\`*])+?)\*\*(?!\*)/

export function wideStrong(src: string, before: string): string | null {
  const words = STRONG.exec(src)?.[1]
  if (!words || /\s$/.test(words)) return null
  const after = src.charAt(words.length + 4)
  const first = words.charAt(0)
  const last = words.charAt(words.length - 1)
  // Either side will do: a wide mark is as often followed by a Latin word ("**…。**Google").
  const opens = MARK.test(first) && (WIDE.test(before) || (WIDE.test(first) && /\S/.test(before)))
  const closes = MARK.test(last) && (WIDE.test(after) || (WIDE.test(last) && /\S/.test(after)))
  return opens || closes ? words : null
}

/** `$$…$$`, over several lines but not across an empty one. */
const FORMULA = /^\$\$((?:\\[^]|(?!\$\$|\n[ \t]*\n)[^\\])+)\$\$/

/** The app's Markdown parser: `marked`, with the allowance above and formulas - `$$…$$`, on its own line a display one, as on the web. */
export const markdown = new Marked({
  gfm: true,
  extensions: [
    {
      name: 'display-formula',
      level: 'block',
      // Given the text from its second character on: only a line's start will do, not the start of that.
      start: (src) => /\n {0,3}\$\$/.exec(src)?.index,
      tokenizer(src) {
        const indent = /^\n? {0,3}/.exec(src)![0]
        const formula = FORMULA.exec(src.slice(indent.length))
        const after = formula && /^[ \t]*(?:\n+|$)/.exec(src.slice(indent.length + formula[0].length))
        if (!formula || !after || !formula[1]!.trim()) return
        return { type: 'display-formula', raw: indent + formula[0] + after[0], text: formula[1]!.trim() }
      },
    },
    {
      name: 'formula',
      level: 'inline',
      start: (src) => src.indexOf('$$'),
      tokenizer(src) {
        const formula = FORMULA.exec(src)
        if (formula?.[1]!.trim()) return { type: 'formula', raw: formula[0], text: formula[1]!.trim() }
      },
    },
  ],
  tokenizer: {
    emStrong(src, _masked, before = '') {
      const words = wideStrong(src, before)
      if (words === null) return false
      return { type: 'strong', raw: `**${words}**`, text: words, tokens: this.lexer.inlineTokens(words) }
    },
  },
})

/**
 * An answer being written, without the formula it is in the middle of: its
 * source would show until the closing dollars came, then turn into something
 * of another size.
 */
export function withoutOpenFormula(text: string): string {
  if (!text.includes('$$')) return text
  let open = -1
  let at = 0
  let fenced = false
  for (const line of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced
    else if (!line.trim()) open = -1
    else if (!fenced) {
      for (const mark of line.matchAll(/`+[^`]*`+|\\[^]|\$\$/g)) if (mark[0] === '$$') open = open < 0 ? at + mark.index : -1
    }
    at += line.length + 1
  }
  return open < 0 ? text : text.slice(0, open)
}
