import { useLayoutEffect, useMemo, useRef, type ComponentRef, type ReactNode, type RefObject } from 'react'
import { View } from 'react-native'
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withTiming, type SharedValue } from 'react-native-reanimated'
import { runOnUI, runOnUISync } from 'react-native-worklets'

/** The web's glide (use-transcript-scroll.ts), longer and with a softer start: here it is most of the screen that is crossed. */
const RISE_MS = 560
const EASE = Easing.bezier(0.32, 0.72, 0, 1)

/** What a row of the transcript does as a message is sent. */
export type RiseRole = /** The message itself. */ 'sent' | /** The answer to it, under it. */ 'reply' | /** All that was there before. */ 'before'

interface Flight {
  /** How far below its place the message is, in px. */
  sent: SharedValue<number>
  /** The same for the rows it pushes up. */
  before: SharedValue<number>
  /** How much of the message, and of what will answer it, is there. */
  shown: SharedValue<number>
  answer: SharedValue<number>
  /** The newest message there was as this one was sent: until this one is drawn, it and its answer are the last rows, and are not to be hidden. */
  last: SharedValue<string>
}

const rectOf = (element: unknown) => (element as { getBoundingClientRect?: () => { y: number; height: number } } | null)?.getBoundingClientRect?.()

/**
 * A message rising out of the message box to its place in the transcript, and
 * the rows above it gliding up by the room it takes. Call `launch` right before
 * the message is put in the transcript. The movement is kept here rather than
 * in the row, for the row changes on the way: the message shown at once gives
 * place to the server's.
 */
export function useRise(sending: boolean, dock: RefObject<ComponentRef<typeof View> | null>, content: () => unknown) {
  const reduced = useReducedMotion()
  const sent = useSharedValue(0)
  const before = useSharedValue(0)
  const shown = useSharedValue(1)
  const answer = useSharedValue(1)
  const last = useSharedValue('')
  const flight = useMemo<Flight>(() => ({ sent, before, shown, answer, last }), [sent, before, shown, answer, last])
  const message = useRef<ComponentRef<typeof View>>(null)
  /** The transcript's height as the message was sent; null while none is on its way in. */
  const height = useRef<number | null>(null)

  const launch = (newest: string) => {
    if (reduced) return
    height.current = rectOf(content())?.height ?? 0
    // Not a frame of either where it will end up: done before the rows are
    // drawn, which start from these, and not a moment after.
    runOnUISync(() => {
      'worklet'
      last.value = newest
      shown.value = 0
      answer.value = 0
    })
  }

  useLayoutEffect(() => {
    if (!sending || height.current === null) return
    const was = height.current
    height.current = null
    const place = rectOf(message.current)
    const box = rectOf(dock.current)
    // From behind the box, whose top it is level with.
    const below = place && box ? Math.max(24, box.y - place.y) : 0
    const pushed = was > 0 ? Math.max(0, (rectOf(content())?.height ?? was) - was) : 0
    const glide = { duration: RISE_MS, easing: EASE }
    runOnUISync(() => {
      'worklet'
      sent.value = below
      before.value = pushed
    })
    // Off once the rows are on the screen: a new chat's transcript takes a
    // while to get there, in which most of the way would be gone unseen. They
    // are handed over at the end of this turn of the script, and put there in
    // the frame after; the one after that is the first to show them.
    requestAnimationFrame(() =>
      runOnUI(() => {
        'worklet'
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            shown.value = 1
            sent.value = withTiming(0, glide)
            before.value = withTiming(0, glide)
            // Done before the server's reply takes this one's place, as a rule: a row put in half faded shows it for a frame.
            answer.value = withDelay(180, withTiming(1, { duration: 200 }))
          }),
        )
      })(),
    )
  })

  return { flight, message, launch }
}

/** A row of the transcript, moved as its part in the sending asks. */
export function Rise({ role, of, flight, at, children }: { role: RiseRole; /** The newest message, by its row's key. */ of: string; flight: Flight; at?: RefObject<ComponentRef<typeof View> | null>; children: ReactNode }) {
  const { sent, before, shown, answer, last } = flight
  const style = useAnimatedStyle(() => {
    if (role !== 'before' && last.value === of) return { opacity: 1, transform: [{ translateY: 0 }] }
    if (role === 'sent') return { opacity: shown.value, transform: [{ translateY: sent.value }] }
    if (role === 'reply') return { opacity: answer.value, transform: [{ translateY: 10 * (1 - answer.value) }] }
    return { opacity: 1, transform: [{ translateY: before.value }] }
  })
  return (
    <Animated.View style={style}>
      <View ref={at} collapsable={false}>
        {children}
      </View>
    </Animated.View>
  )
}
