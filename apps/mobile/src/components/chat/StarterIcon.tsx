import type { ReactNode } from 'react'
import { useColorScheme } from 'react-native'
import Svg, { Circle, Path, Rect } from 'react-native-svg'

import { useColors } from '@/theme'

/** The new chat's starters, in order. */
export const STARTERS = ['explain', 'code', 'polish', 'plan', 'compare', 'ideas'] as const
export type Starter = (typeof STARTERS)[number]

/** Each drawing's one touch of colour, by day and by night (the web's `--n-drawing-accent`). */
const HUES: Record<Starter, [string, string]> = {
  explain: ['#d97706', '#fbbf24'],
  code: ['#2563eb', '#60a5fa'],
  polish: ['#db2777', '#f472b6'],
  plan: ['#059669', '#34d399'],
  compare: ['#7c3aed', '#a78bfa'],
  ideas: ['#ca8a04', '#facc15'],
}

/** The web's drawings (its StarterIcon), line for line: `a` is the coloured touch. */
const DRAWINGS: Record<Starter, (a: string) => ReactNode> = {
  explain: (a) => (
    <>
      <Path d="M12 6.5C10.3 5.3 7.8 4.8 4.5 5v12.5c3.3-.2 5.8.3 7.5 1.5 1.7-1.2 4.2-1.7 7.5-1.5V5c-3.3-.2-5.8.3-7.5 1.5Z" />
      <Path d="M12 6.5V19" />
      <Path fill={a} stroke={a} strokeWidth={0.6} d="M16 7.8c.25 1.36.84 1.95 2.2 2.2-1.36.25-1.95.84-2.2 2.2-.25-1.36-.84-1.95-2.2-2.2 1.36-.25 1.95-.84 2.2-2.2Z" />
    </>
  ),
  code: (a) => (
    <>
      <Path d="M8.5 7.5 4 12l4.5 4.5" />
      <Path d="M15.5 7.5 20 12l-4.5 4.5" />
      <Path stroke={a} d="M12 8.5v7" />
    </>
  ),
  polish: (a) => (
    <>
      <Path d="M12 20.5 7.5 13.5 9.5 7h5l2 6.5Z" />
      <Path d="M12 20.5V15" />
      <Circle cx={12} cy={13} r={1.2} />
      <Path d="M9.5 7V4h5v3" />
      <Path fill={a} stroke={a} strokeWidth={0.6} d="M19.3 14.3c.25 1.36.84 1.95 2.2 2.2-1.36.25-1.95.84-2.2 2.2-.25-1.36-.84-1.95-2.2-2.2 1.36-.25 1.95-.84 2.2-2.2Z" />
    </>
  ),
  plan: (a) => (
    <>
      <Rect x={5} y={4.5} width={14} height={16} rx={2.5} />
      <Rect x={9} y={3} width={6} height={3} rx={1} />
      <Path stroke={a} d="m8.2 11.3 1.4 1.4 2.4-2.6" />
      <Path d="M14 11.5h2" />
      <Circle cx={9.6} cy={16.2} r={1.1} />
      <Path d="M14 16.2h2" />
    </>
  ),
  compare: (a) => (
    <>
      <Path d="M12 5.5v13.5M8.5 19.5h7" />
      <Path d="M4.5 7.5h15" />
      <Circle cx={12} cy={5} r={1} />
      <Path d="M4.5 7.5 2.6 12.5M4.5 7.5l1.9 5" />
      <Path d="M2.4 12.5a2.1 2.1 0 0 0 4.2 0Z" />
      <Path stroke={a} d="m19.5 7.5-1.9 5M19.5 7.5l1.9 5" />
      <Path fill={a} stroke={a} strokeWidth={0.6} d="M17.4 12.5a2.1 2.1 0 0 0 4.2 0Z" />
    </>
  ),
  ideas: (a) => (
    <>
      <Path d="M8 16.5H7a3.6 3.6 0 0 1-.5-7.2A5.2 5.2 0 0 1 16.4 8a3.9 3.9 0 0 1 1 7.7" />
      <Path stroke={a} d="M13 11.5 10.8 15.3h3.2l-2 3.9" />
    </>
  ),
}

export function StarterIcon({ starter, size = 18 }: { starter: Starter; size?: number }) {
  const colors = useColors()
  const dark = useColorScheme() === 'dark'
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={colors.text} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round">
      {DRAWINGS[starter](HUES[starter][dark ? 1 : 0])}
    </Svg>
  )
}
