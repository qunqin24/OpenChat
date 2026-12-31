import { useId } from 'react'
import { StyleSheet } from 'react-native'
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg'

/** Where the stops of the fade are, and how much of the colour is left at each: eased at both ends, so it has no visible line. */
const FADE = [
  [0, 1],
  [0.2, 0.9],
  [0.4, 0.68],
  [0.6, 0.38],
  [0.8, 0.12],
  [1, 0],
] as const

/**
 * The page's colour behind a bar that floats over a list: whole from the edge
 * of the screen for `solid`, then thinning out to nothing over `fade`. What
 * scrolls under the bar goes out of sight before it reaches the clock, the
 * bar's buttons or the home indicator.
 */
export function EdgeVeil({ edge, solid, fade, color }: { edge: 'top' | 'bottom'; solid: number; fade: number; color: string }) {
  const id = `veil${useId().replace(/\W/g, '')}`
  const height = Math.max(0, solid) + fade
  const from = Math.max(0, solid) / height
  return (
    <Svg pointerEvents="none" style={[styles.veil, edge === 'top' ? styles.top : styles.bottom]} width="100%" height={height}>
      <Defs>
        <LinearGradient id={id} x1="0" y1={edge === 'top' ? '0' : '1'} x2="0" y2={edge === 'top' ? '1' : '0'}>
          {FADE.map(([at, opacity]) => (
            <Stop key={at} offset={from + (1 - from) * at} stopColor={color} stopOpacity={opacity} />
          ))}
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height={height} fill={`url(#${id})`} />
    </Svg>
  )
}

const styles = StyleSheet.create({
  veil: { position: 'absolute', left: 0, right: 0 },
  top: { top: 0 },
  bottom: { bottom: 0 },
})
