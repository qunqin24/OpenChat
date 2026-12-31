import { liteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor.js'
import { RegisterHTMLHandler } from 'mathjax-full/js/handlers/html.js'
import { TeX } from 'mathjax-full/js/input/tex.js'
import 'mathjax-full/js/input/tex/ams/AmsConfiguration.js'
import 'mathjax-full/js/input/tex/base/BaseConfiguration.js'
import 'mathjax-full/js/input/tex/boldsymbol/BoldsymbolConfiguration.js'
import 'mathjax-full/js/input/tex/cancel/CancelConfiguration.js'
import 'mathjax-full/js/input/tex/color/ColorConfiguration.js'
import 'mathjax-full/js/input/tex/mathtools/MathtoolsConfiguration.js'
import 'mathjax-full/js/input/tex/newcommand/NewcommandConfiguration.js'
import 'mathjax-full/js/input/tex/textmacros/TextMacrosConfiguration.js'
import { mathjax } from 'mathjax-full/js/mathjax.js'
import { SVG } from 'mathjax-full/js/output/svg.js'

/** A formula set: its drawing, and its size in ems - how far it reaches above the line it stands on, and below. */
export interface Formula {
  xml: string
  width: number
  above: number
  below: number
}

const adaptor = liteAdaptor()
RegisterHTMLHandler(adaptor)

const page = mathjax.document('', {
  InputJax: new TeX({
    // Nothing that opens a link or loads more (href, require, autoload): a formula is the model's output.
    packages: ['base', 'ams', 'newcommand', 'boldsymbol', 'cancel', 'color', 'mathtools', 'textmacros'],
    formatError: (_jax: unknown, error: Error) => {
      throw error
    },
  }),
  // The glyphs as outlines in the drawing itself: no font to load, and none to be missing.
  OutputJax: new SVG({ fontCache: 'none' }),
})

const KEPT = 400
const set = new Map<string, Formula | null>()

/**
 * TeX as a drawing (MathJax, where the web has KaTeX, which needs a browser to
 * lay its formulas out). Null for what is not TeX, to be shown as written.
 */
export function typeset(tex: string, display: boolean): Formula | null {
  const key = `${display ? 'd' : 'i'}${tex}`
  const known = set.get(key)
  if (known !== undefined) return known
  const formula = draw(tex, display)
  // The oldest goes first: a long answer being written sets a few at a time.
  if (set.size >= KEPT) set.delete(set.keys().next().value!)
  set.set(key, formula)
  return formula
}

function draw(tex: string, display: boolean): Formula | null {
  try {
    // A number at the edge of the page would need the page's width: it follows the formula instead.
    const source = tex.replace(/\\tag\*?\{([^{}]*)\}/g, '\\qquad\\text{($1)}')
    const xml = adaptor.innerHTML(page.convert(source, { display }))
    // Thousandths of an em, from the baseline.
    const box = /viewBox="(\S+) (\S+) (\S+) (\S+)"/.exec(xml)?.slice(1).map(Number)
    if (!box || box.some(Number.isNaN)) return null
    const [, top, width, height] = box as [number, number, number, number]
    return { xml, width: width / 1000, above: -top / 1000, below: (height + top) / 1000 }
  } catch {
    return null
  }
}
