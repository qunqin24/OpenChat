import { useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, { Easing, runOnJS, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withSequence, withTiming } from 'react-native-reanimated'
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg'

import { useColors } from '@/theme'

/** A palette a round comes into focus in (the web's DevelopingPicture): sunset, deep sea, forest, morning mist, amber, twilight. */
const PALETTES = [
  ['#c2416b', '#f08a4b', '#ffd27a'],
  ['#0b6e8a', '#2fb6a7', '#7fd3e8'],
  ['#2f6b3f', '#8fbf5a', '#e0c55b'],
  ['#b2588a', '#f2a7b8', '#c6b7f2'],
  ['#a2481b', '#e8913a', '#f6c96b'],
  ['#3446a8', '#6e7ff0', '#e07ac0'],
]

/** Where each colour sits, and how far it wanders in a round, as shares of the card. */
const SPOTS = [
  { x: 30, y: 30, r: 62, dx: 0.08, dy: 0.06 },
  { x: 74, y: 46, r: 58, dx: -0.1, dy: 0.04 },
  { x: 44, y: 78, r: 60, dx: 0.06, dy: -0.09 },
]

/** Coming into focus, held, going soft again: the web's nine-second round. */
const RISE = 5600
const HOLD = 1600
const FALL = 1800
const EASE = Easing.inOut(Easing.cubic)

/**
 * The colour field under a picture being made (「显影」): soft pools of colour
 * that come up together and sink back, another palette each round. With
 * reduced motion they stay put and only come and go, slowly.
 */
export function DevelopingField({ seed }: { seed: number }) {
  const colors = useColors()
  const reduced = useReducedMotion()
  const [round, setRound] = useState(seed)
  const focus = useSharedValue(0)
  useEffect(() => {
    const slow = reduced ? 2 : 1
    focus.set(
      withSequence(
        withTiming(1, { duration: RISE * slow, easing: EASE }),
        withDelay(
          HOLD,
          withTiming(0, { duration: FALL * slow, easing: EASE }, (finished) => {
            if (finished) runOnJS(setRound)(round + 1)
          }),
        ),
      ),
    )
  }, [round, reduced, focus])
  const palette = PALETTES[round % PALETTES.length]!
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.panel }]} pointerEvents="none">
      {SPOTS.map((spot, i) => (
        <Spot key={i} spot={spot} color={palette[i]!} focus={focus} still={reduced} />
      ))}
    </View>
  )
}

function Spot({ spot, color, focus, still }: { spot: (typeof SPOTS)[number]; color: string; focus: { value: number }; still: boolean }) {
  const [size, setSize] = useState({ width: 0, height: 0 })
  const move = useAnimatedStyle(() => ({
    opacity: 0.12 + 0.6 * focus.value,
    transform: still
      ? []
      : [{ translateX: size.width * spot.dx * focus.value }, { translateY: size.height * spot.dy * focus.value }, { scale: 1.12 - 0.12 * focus.value }],
  }))
  const id = `spot-${spot.x}-${spot.y}`
  return (
    <Animated.View style={[StyleSheet.absoluteFill, move]} onLayout={(event) => setSize(event.nativeEvent.layout)}>
      <Svg width="100%" height="100%">
        <Defs>
          <RadialGradient id={id} cx={`${spot.x}%`} cy={`${spot.y}%`} r={`${spot.r}%`}>
            <Stop offset="0" stopColor={color} stopOpacity={1} />
            <Stop offset="1" stopColor={color} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#${id})`} />
      </Svg>
    </Animated.View>
  )
}
