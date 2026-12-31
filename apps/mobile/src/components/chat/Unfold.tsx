import { useLayoutEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, { Easing, runOnJS, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated'

/** How long a part takes to open or close, in ms. */
export const UNFOLD_MS = 260
const EASE = Easing.bezier(0.32, 0.72, 0, 1)

/** An element's laid-out height, read at once rather than from a layout event a frame later. */
export function heightOf(view: ComponentRef<typeof View> | null): number {
  return (view as { getBoundingClientRect?: () => { height: number } } | null)?.getBoundingClientRect?.().height ?? 0
}

/**
 * What a line opens onto, unrolling from under it and rolled back up; not
 * drawn at all while closed. Its height is measured before anything is on the
 * screen, so no frame shows it at any other. Open, it is as tall as what it
 * holds, which may still be growing.
 */
export function Unfold({ open, children }: { open: boolean; children: ReactNode }) {
  const reduced = useReducedMotion()
  const [mounted, setMounted] = useState(open)
  if (open && !mounted) setMounted(true)
  const inner = useRef<ComponentRef<typeof View>>(null)
  /** The height shown; below zero, its own. */
  const height = useSharedValue(open ? -1 : 0)
  const was = useRef(open)
  /** What it is opening to, while it opens. */
  const target = useRef<number | null>(null)

  const unroll = (to: number) => {
    target.current = to
    height.set(
      withTiming(to, { duration: reduced ? 0 : UNFOLD_MS, easing: EASE }, (finished) => {
        if (finished) height.value = -1
      }),
    )
  }
  useLayoutEffect(() => {
    if (was.current === open) return
    was.current = open
    const full = heightOf(inner.current)
    if (open) return unroll(full)
    target.current = null
    if (height.get() < 0) height.set(full)
    height.set(
      withTiming(0, { duration: reduced ? 0 : UNFOLD_MS, easing: EASE }, (finished) => {
        if (finished) runOnJS(setMounted)(false)
      }),
    )
  })

  const style = useAnimatedStyle(() => ({ height: height.value < 0 ? 'auto' : height.value }))
  if (!mounted) return null
  return (
    <Animated.View style={[styles.clip, style]}>
      <View
        ref={inner}
        collapsable={false}
        // What it holds settled on another height on the way: it opens to that.
        onLayout={(event) => {
          const { height: full } = event.nativeEvent.layout
          if (target.current !== null && Math.abs(full - target.current) > 1 && height.get() >= 0) unroll(full)
        }}
      >
        {children}
      </View>
    </Animated.View>
  )
}

// Cut as 'hidden' cuts; but only under 'scroll' is what it holds laid out at its
// own height, rather than squeezed into the height shown.
const styles = StyleSheet.create({ clip: { overflow: 'scroll' } })
