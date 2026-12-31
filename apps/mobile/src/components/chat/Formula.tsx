import { createContext, useContext } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { SvgXml } from 'react-native-svg'
import type { Token } from 'marked'

import type { Formula } from '@/lib/tex'
import { useColors } from '@/theme'

/** The size and colour of the words a formula stands among. */
export const Among = createContext<{ size: number; color?: string }>({ size: 16 })

/** The formulas' letters are small for their size: at this many times the words', they look the same (the web's KaTeX does as much). */
const SCALE = 1.15

/** Loaded with the first formula met: most conversations have none, and it is large. */
function typeset(tex: string, display: boolean): Formula | null {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return (require('@/lib/tex') as typeof import('@/lib/tex')).typeset(tex, display)
}

/** A formula among words: a drawing in the line, standing on its baseline. */
export function InlineFormula({ tex, raw }: { tex: string; raw: string }) {
  const colors = useColors()
  const { size, color = colors.text } = useContext(Among)
  const formula = typeset(tex, false)
  if (!formula) return raw
  const em = size * SCALE
  const height = (formula.above + formula.below) * em
  return (
    // The text puts the foot of this on its baseline, so it is only as tall as what is above: the rest hangs out below.
    <View style={{ width: formula.width * em, height: formula.above * em }} accessible accessibilityLabel={tex}>
      <View style={[styles.hanging, { width: formula.width * em, height }]}>
        <SvgXml xml={formula.xml} width={formula.width * em} height={height} color={color} />
      </View>
    </View>
  )
}

/** A formula on lines of its own, in the middle; a wide one scrolls sideways. */
export function DisplayFormula({ tex, raw }: { tex: string; raw: string }) {
  const colors = useColors()
  const { size, color = colors.text } = useContext(Among)
  const formula = typeset(tex, true)
  if (!formula) return <Text style={{ color, fontSize: size, lineHeight: size * 1.6 }}>{raw.trim()}</Text>
  const em = size * SCALE
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.display}>
      <View accessible accessibilityLabel={tex}>
        <SvgXml xml={formula.xml} width={formula.width * em} height={(formula.above + formula.below) * em} color={color} />
      </View>
    </ScrollView>
  )
}

/** How far the words' own letters reach above their line and below it, for their size (Roboto's). */
const ASCENT = 0.93
const DESCENT = 0.24

/**
 * The line height a text needs for the formulas in it, where that is more than
 * its own: a fraction is taller than a line, and lines of a set height would
 * run it into the next. `drop` is how much lower than usual that puts the
 * first words' baseline within their line.
 */
export function roomFor(tokens: Token[] | undefined, size: number, lineHeight: number): { lineHeight: number; drop: number } | null {
  let above = size * ASCENT
  let below = 0
  const look = (token: Token) => {
    if (token.type === 'formula') {
      const formula = typeset((token as unknown as { text: string }).text, false)
      if (formula) {
        above = Math.max(above, formula.above * size * SCALE)
        below = Math.max(below, formula.below * size * SCALE)
      }
    }
    if ('tokens' in token) token.tokens?.forEach(look)
  }
  tokens?.forEach(look)
  // The text shares out what a line has over what stands on it equally above
  // and below, and does not know of what hangs out under a formula.
  const descent = size * DESCENT
  const needed = Math.ceil(Math.max(above + descent, above + 2 * below - descent) + 4)
  return needed > lineHeight ? { lineHeight: needed, drop: (needed + above - descent) / 2 - (lineHeight + size * (ASCENT - DESCENT)) / 2 } : null
}

const styles = StyleSheet.create({
  hanging: { position: 'absolute', top: 0, left: 0 },
  display: { flexGrow: 1, justifyContent: 'center', paddingVertical: 4 },
})
