import AsyncStorage from '@react-native-async-storage/async-storage'
import { useCallback, useRef } from 'react'
import { useWindowDimensions } from 'react-native'
import { useManualGesture, useNativeGesture, useSimultaneousGestures } from 'react-native-gesture-handler'
import { runOnJS, useSharedValue } from 'react-native-reanimated'
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'

import { handOf, readStroke, weigh, type Hand } from '@/lib/hand'

/** Slower than this, in ms, a stroke is a drag that follows the reading, not a turn of the thumb. */
const LONGEST = 900

/**
 * The hand the phone was last seen held in, for this device; null until its
 * strokes have said. Kept, since most people hold it the same way every time.
 */
export const useHand = create<{ hand: Hand | null; set: (hand: Hand | null) => void }>()(
  persist((set) => ({ hand: null, set: (hand) => set({ hand }) }), {
    name: 'openchat.hand',
    storage: createJSONStorage(() => AsyncStorage),
    partialize: ({ hand }) => ({ hand }),
  }),
)

/**
 * Watches the strokes that scroll a list, and keeps `useHand`: the gesture for
 * the detector around the list itself. The watch never activates, so it takes
 * nothing from the list or what is in it. A touch handler would not do, as the
 * list takes the touch over once it scrolls.
 */
export function useHandWatch() {
  const { width } = useWindowDimensions()
  const belief = useRef(0)
  const read = useCallback(
    (stroke: number[]) => {
      belief.current = weigh(belief.current, readStroke(stroke, width))
      const { hand, set } = useHand.getState()
      const next = handOf(belief.current, hand)
      if (next !== hand) set(next)
    },
    [width],
  )

  /** The stroke being drawn; empty when there is none, or it has a second finger in it. */
  const stroke = useSharedValue<number[]>([])
  const began = useSharedValue(0)
  const watch = useManualGesture({
    onTouchesDown: (event) => {
      'worklet'
      const touch = event.allTouches[0]
      stroke.value = touch && event.numberOfTouches === 1 ? [touch.absoluteX, touch.absoluteY] : []
      began.value = Date.now()
    },
    onTouchesMove: (event) => {
      'worklet'
      const touch = event.allTouches[0]
      if (!touch || stroke.value.length === 0) return
      stroke.modify((points) => {
        'worklet'
        points.push(touch.absoluteX, touch.absoluteY)
        return points
      })
    },
    onTouchesUp: () => {
      'worklet'
      if (stroke.value.length > 0 && Date.now() - began.value < LONGEST) runOnJS(read)([...stroke.value])
      stroke.value = []
    },
    onTouchesCancel: () => {
      'worklet'
      stroke.value = []
    },
  })
  // The list's own scrolling, named so the watch may go on beside it: a list the
  // gesture library does not know of cancels every gesture when it takes the touch.
  const scroll = useNativeGesture({ shouldCancelWhenOutside: false })
  return useSimultaneousGestures(watch, scroll)
}
