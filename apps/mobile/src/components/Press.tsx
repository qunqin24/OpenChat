import type { ReactNode } from 'react'
import { Pressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native'
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSpring, withTiming } from 'react-native-reanimated'

const AnimatedPressable = Animated.createAnimatedComponent(Pressable)

/**
 * Something to press that gives under the finger: it draws in a little, takes
 * `tint` as its ground where one is given, and springs back. Without movement
 * it only pales.
 */
export function Press({
  style,
  scale = 0.96,
  tint,
  onPressIn,
  onPressOut,
  children,
  ...props
}: Omit<PressableProps, 'style' | 'children'> & { style?: StyleProp<ViewStyle>; scale?: number; tint?: string; children?: ReactNode }) {
  const reduced = useReducedMotion()
  const down = useSharedValue(0)
  const give = useAnimatedStyle(() => ({
    opacity: tint && !reduced ? 1 : 1 - 0.3 * down.value,
    transform: [{ scale: reduced ? 1 : 1 - (1 - scale) * down.value }],
  }))
  const ground = useAnimatedStyle(() => ({ opacity: down.value }))
  return (
    <AnimatedPressable
      {...props}
      onPressIn={(event) => {
        down.set(withTiming(1, { duration: 90 }))
        onPressIn?.(event)
      }}
      onPressOut={(event) => {
        down.set(reduced ? withTiming(0, { duration: 160 }) : withSpring(0, { damping: 16, stiffness: 320, mass: 0.6 }))
        onPressOut?.(event)
      }}
      style={[style, give]}
    >
      {tint ? <Animated.View pointerEvents="none" style={[{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, borderRadius: 999, backgroundColor: tint }, ground]} /> : null}
      {children}
    </AnimatedPressable>
  )
}
