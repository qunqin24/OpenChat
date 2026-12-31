import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentRef, type RefObject } from 'react'
import { Keyboard, useWindowDimensions, type FlatList, type View } from 'react-native'
import { useReducedMotion } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { turnOutline } from '@openchat/chat-core/outline'
import type { Turn } from '@openchat/chat-core/transcript'

import { HEADER } from '@/components/Header'
import { readingKey, stepToward, type ReadingRow } from '@/lib/turn-reading'

/** Between the header and the question scrolled to. */
const UNDER_HEADER = 12
/** How far below the header a question is taken as being read (the web's READING_LINE). */
const READING_LINE = 96
/** Between two steps toward a row: enough for the list to draw what the last one reached. */
const STEP_MS = 80
/** The sheet going down and the keyboard with it move the list: not done before they have. */
const SETTLE_MS = 500
/** A glide to a row that is near. */
const GLIDE_MS = 450
/** Steps before giving up, and steps in a row that the list would not move. */
const MAX_STEPS = 60
const MAX_STUCK = 8

type Handle = ComponentRef<typeof View>

/** The drawn rows' views, by key. */
function createRegistry() {
  const views = new Map<string, Handle>()
  const refs = new Map<string, (view: Handle | null) => void>()
  return {
    views,
    ref(key: string) {
      let ref = refs.get(key)
      if (!ref) {
        ref = (view) => {
          if (view) views.set(key, view)
          else views.delete(key)
        }
        refs.set(key, ref)
      }
      return ref
    },
  }
}

/** Where on the screen each drawn row starts. */
function topsOf(views: ReadonlyMap<string, Handle>) {
  const tops = new Map<string, number>()
  for (const [key, view] of views) {
    const rect = (view as unknown as { getBoundingClientRect?: () => { y: number; height: number } }).getBoundingClientRect?.()
    if (rect && rect.height > 0) tops.set(key, rect.y)
  }
  return tops
}

/**
 * The conversation navigator's side of the transcript: the entries of its
 * sheet, which question is being read as it opens, and the way to a picked one
 * in the inverted list, however far off. Every row drawn is wrapped in a view
 * given `row(key)`, which is how rows are measured: the list runs on past the
 * top of the screen, so its own notion of what is visible will not do.
 */
export function useTurnNavigation<Row extends ReadingRow>(list: RefObject<FlatList<Row> | null>, rows: readonly Row[], turns: readonly Turn[]) {
  const insets = useSafeAreaInsets()
  const { height: screen } = useWindowDimensions()
  const reduced = useReducedMotion()
  const [registry] = useState(createRegistry)
  const [open, setOpen] = useState(false)
  const [reading, setReading] = useState<string | null>(null)
  const entries = useMemo(() => turnOutline(turns), [turns])

  // As they are now, for steps taken after the render that started them.
  const latest = useRef(rows)
  useLayoutEffect(() => {
    latest.current = rows
  }, [rows])

  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const cancel = useCallback(() => clearTimeout(timer.current), [])
  useEffect(() => cancel, [cancel])

  const header = insets.top + HEADER
  const offsetNow = () => (list.current?.getNativeScrollRef() as { scrollTop?: number } | null)?.scrollTop ?? 0

  const show = () => {
    cancel()
    Keyboard.dismiss()
    setReading(readingKey(latest.current, topsOf(registry.views), header + READING_LINE, offsetNow() < 4))
    setOpen(true)
  }
  const close = () => setOpen(false)

  const pick = (key: string) => {
    cancel()
    setOpen(false)
    const started = Date.now()
    let steps = 0
    let stuck = 0
    let there = 0
    let before = -1
    const step = () => {
      const index = latest.current.findIndex((row) => row.key === key)
      if (index < 0 || !list.current || steps++ >= MAX_STEPS) return
      const offset = offsetNow()
      const next = stepToward(latest.current, index, topsOf(registry.views), header + UNDER_HEADER, offset)
      const arrived = next.off !== null && Math.abs(next.off) < 2
      there = arrived ? there + 1 : 0
      // Held at an end of the list: a row near the start or the end of the
      // conversation cannot reach the header.
      stuck = !arrived && Math.abs(offset - before) < 1 ? stuck + 1 : 0
      before = offset
      if ((there >= 3 && Date.now() - started >= SETTLE_MS) || stuck >= MAX_STUCK) return
      const glide = steps === 1 && !reduced && next.off !== null && Math.abs(next.off) < screen
      if (!arrived) list.current.scrollToOffset({ offset: next.offset, animated: glide })
      timer.current = setTimeout(step, glide ? GLIDE_MS : STEP_MS)
    }
    step()
  }

  return {
    /** For the view around each row. */
    row: (key: string) => registry.ref(key),
    show,
    /** The reader took hold of the transcript: stop moving it. */
    cancel,
    /** What the sheet takes. */
    sheet: { open, entries, reading, onPick: pick, onClose: close },
  }
}
