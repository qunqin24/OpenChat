import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'

import type { Turn } from '@openchat/chat-core/transcript'
import { prefersReducedMotion, smoothScrollBehavior } from '@/lib/motion'

/** Distance from the bottom, in px, still counted as "parked at the tail". */
const BOTTOM_SLACK = 24
/** Turns drawn when a conversation opens, and drawn more of each time the reader nears the top. */
const TURN_STEP = 20
/** How close to the top, in px, the reader must be before older turns are drawn (or loaded). */
const TOP_REACH = 800
/** How long the composer takes to glide from the new-chat page's middle to the foot. */
const DOCK_GLIDE_MS = 420

/**
 * Manages transcript windowing, scroll anchoring on older-turn expansion,
 * tail-following during streaming, upward-leave gesture detection, and the
 * welcome-to-chat composer dock glide.
 */
export function useTranscriptScroll({
  structuralTurns,
  isEmpty,
  transcriptShown,
  hasOlder,
  isPending,
  isFetchingNextPage,
  isFetchNextPageError,
  fetchNextPage,
  streamed,
  outgoing,
  replacing,
}: {
  structuralTurns: Turn[]
  isEmpty: boolean
  transcriptShown: boolean
  hasOlder: boolean
  isPending: boolean
  isFetchingNextPage: boolean
  isFetchNextPageError: boolean
  fetchNextPage: () => Promise<unknown>
  streamed: number
  outgoing: unknown
  replacing: unknown
}) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const columnRef = useRef<HTMLDivElement>(null)
  const dock = useRef<HTMLDivElement>(null)
  const parked = useRef(true)
  const [showJump, setShowJump] = useState(false)

  // Only the end of a long transcript is drawn: the last turns, then 20 more
  // each time the reader scrolls near the top, then — once the drawn turns
  // reach the oldest loaded one — the next older page from the server. The
  // window's top is a turn, not a count, so turns arriving at the end do not
  // push the one at the top away from a reader who has scrolled up.
  // A page can begin in the middle of a reply (its question is in the page
  // before): that half-turn waits for its other half rather than being drawn.
  const floor = hasOlder && structuralTurns[0]?.kind === 'assistant' ? 1 : 0
  const [topKey, setTopKey] = useState<string>()
  const topIndex = topKey ? structuralTurns.findIndex((turn) => turn.key === topKey) : -1
  const start = Math.max(floor, topIndex >= 0 ? topIndex : structuralTurns.length - TURN_STEP)
  const anchor = useRef<{ el: HTMLElement; top: number } | null>(null)

  const parkAtBottom = useCallback(() => {
    parked.current = true
  }, [])

  const focusComposer = useCallback(() => {
    dock.current?.querySelector<HTMLTextAreaElement>('textarea')?.focus()
  }, [])

  // Leaving the new-chat page (`.n-main.is-welcome`), the composer glides from
  // the middle of the page to its foot rather than jumping there: where it
  // stood is noted on welcome layout/resize, and the frame the page stops being
  // a welcome it is moved back there and let go (its width follows in CSS).
  const dockTop = useRef<number | null>(null)
  const wasWelcome = useRef(isEmpty)
  useLayoutEffect(() => {
    const element = dock.current
    if (!element) return
    const top = element.getBoundingClientRect().top
    const from = dockTop.current
    if (wasWelcome.current && !isEmpty && from !== null && Math.abs(from - top) > 4 && !prefersReducedMotion()) {
      element.animate([{ transform: `translateY(${from - top}px)` }, { transform: 'none' }], {
        duration: DOCK_GLIDE_MS,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      })
    }
    wasWelcome.current = isEmpty
    dockTop.current = top
  }, [isEmpty])
  useEffect(() => {
    if (!isEmpty) return
    const measure = () => {
      if (dock.current) dockTop.current = dock.current.getBoundingClientRect().top
    }
    window.addEventListener('resize', measure, { passive: true })
    return () => window.removeEventListener('resize', measure)
  }, [isEmpty])

  const scrollToBottom = useCallback((behavior: ScrollBehavior = smoothScrollBehavior()) => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTo({ top: el.scrollHeight, behavior })
    parked.current = true
    setShowJump(false)
  }, [])

  // Notes which message sits at the top of the screen and where, to put it
  // back once turns have been added above it. The first one that starts below
  // the top bar, not the one cut off by it: a message partly out of sight can
  // itself change height as the browser draws it, and the place held would
  // move with it.
  const holdPlace = () => {
    const scroller = scrollRef.current
    if (!scroller) return
    const top = scroller.getBoundingClientRect().top
    const shown = top + parseFloat(getComputedStyle(scroller).paddingTop)
    let held: HTMLElement | undefined
    for (const child of columnRef.current?.children ?? []) {
      if (!(child instanceof HTMLElement) || child.dataset.edge) continue
      const rect = child.getBoundingClientRect()
      if (rect.bottom <= top) continue
      held = child
      if (rect.top >= shown) break
    }
    if (held) anchor.current = { el: held, top: held.getBoundingClientRect().top - top }
  }

  // Draws older turns when the reader is near the top: more of what is loaded,
  // else the next page of it. Run on scrolling, and again whenever what it
  // reads changes, so it goes on until the reader is no longer near the top.
  const loadOlder = () => {
    const scroller = scrollRef.current
    if (!scroller || isPending || scroller.scrollTop >= TOP_REACH) return
    const above = structuralTurns[Math.max(floor, start - TURN_STEP)]
    if (start > floor && above) {
      holdPlace()
      setTopKey(above.key)
    } else if (hasOlder && !isFetchingNextPage && !isFetchNextPageError) {
      void fetchNextPage()
    }
  }
  const loadOlderAfterChange = useEffectEvent(loadOlder)
  useEffect(() => {
    const frame = requestAnimationFrame(() => loadOlderAfterChange())
    return () => cancelAnimationFrame(frame)
  }, [start, floor, structuralTurns.length, hasOlder, isFetchingNextPage, isPending])

  // The furthest down the view has been since it was last parked at the end.
  const peak = useRef(0)
  const handleScroll = () => {
    const el = scrollRef.current
    if (!el) return
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight
    // Only the reader going up lets go of the end. A scroll that is still on
    // its way down (the jump button's smooth scroll) passes through positions
    // short of the end, and the reply keeps growing under it; taking those for
    // "the reader left" stopped following the moment the button was pressed.
    // Up is measured from the furthest point down, not from the last event: a
    // trackpad read slowly moves a pixel or less per event, and each step
    // alone never looked like going up.
    if (distance <= BOTTOM_SLACK) {
      parked.current = true
      peak.current = el.scrollTop
    } else if (parked.current) {
      if (el.scrollTop < peak.current - 1) parked.current = false
      else peak.current = Math.max(peak.current, el.scrollTop)
    }
    // Not following: the peak is wherever the view is, so that parking it again
    // (the jump button, a send) measures from there and not from an old peak.
    if (!parked.current) peak.current = el.scrollTop
    setShowJump(!parked.current)
    loadOlder()
  }

  // The reader going up, told by what they do rather than by where the view
  // lands: while a reply grows, following moves the view down every frame, so
  // a slow read upwards (a trackpad, a pixel at a time) was overtaken before
  // it ever showed as a position above the end. Any of these lets go at once;
  // reaching the end again (handleScroll) takes it back.
  useEffect(() => {
    const scroller = scrollRef.current
    if (!transcriptShown || !scroller) return
    let check = 0
    const leave = () => {
      if (!parked.current || scroller.scrollTop <= 0) return
      parked.current = false
      cancelAnimationFrame(check)
      check = requestAnimationFrame(() => {
        if (parked.current) return
        if (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= BOTTOM_SLACK) parked.current = true
        setShowJump(!parked.current)
      })
    }
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY < 0) leave()
    }
    let touchY: number | null = null
    const onTouchStart = (event: TouchEvent) => {
      touchY = event.touches[0]?.clientY ?? null
    }
    const onTouchMove = (event: TouchEvent) => {
      const y = event.touches[0]?.clientY
      // The finger moving down scrolls the transcript up.
      if (touchY !== null && y !== undefined && y > touchY + 2) leave()
    }
    // Keys scroll the transcript only when nothing else has the focus.
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target
      if (target instanceof Node && target !== document.body && !scroller.contains(target)) return
      if (target instanceof HTMLElement && target.closest('textarea, input, select, button, [contenteditable], [role]')) return
      if (event.key === 'ArrowUp' || event.key === 'PageUp' || event.key === 'Home') leave()
    }
    // A press on the scroller itself, not on a message: its scrollbar.
    const onPointerDown = (event: PointerEvent) => {
      if (event.target === scroller) leave()
    }
    scroller.addEventListener('wheel', onWheel, { passive: true })
    scroller.addEventListener('touchstart', onTouchStart, { passive: true })
    scroller.addEventListener('touchmove', onTouchMove, { passive: true })
    scroller.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      cancelAnimationFrame(check)
      scroller.removeEventListener('wheel', onWheel)
      scroller.removeEventListener('touchstart', onTouchStart)
      scroller.removeEventListener('touchmove', onTouchMove)
      scroller.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [transcriptShown])

  // Whenever the column or the screen changes size: a reader parked at the end
  // is kept there, and one who is now at the end is parked again.
  useEffect(() => {
    const scroller = scrollRef.current
    const column = columnRef.current
    if (!transcriptShown || !scroller || !column) return
    const observer = new ResizeObserver(() => {
      if (parked.current) {
        scroller.scrollTop = scroller.scrollHeight
        return
      }
      if (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > BOTTOM_SLACK) return
      parked.current = true
      setShowJump(false)
    })
    observer.observe(column)
    observer.observe(scroller)
    return () => observer.disconnect()
  }, [transcriptShown])

  // Pins the window's top once there is a transcript to window.
  const pinned = structuralTurns[start]
  if (topKey === undefined && !isPending && pinned) setTopKey(pinned.key)

  // Turns added above keep the message the reader is looking at where it was.
  useLayoutEffect(() => {
    const held = anchor.current
    anchor.current = null
    const scroller = scrollRef.current
    const column = columnRef.current
    if (!held || !scroller || !column) return
    let left = scroller.scrollTop
    const restore = () => {
      if (!held.el.isConnected || Math.abs(scroller.scrollTop - left) > 1) return stop()
      const shift = held.el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - held.top
      if (shift) scroller.scrollTop += shift
      left = scroller.scrollTop
    }
    restore()
    const observer = new ResizeObserver(restore)
    observer.observe(column)
    const touches = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const
    const timer = window.setTimeout(stop, 1000)
    function stop() {
      observer.disconnect()
      window.clearTimeout(timer)
      for (const type of touches) scroller?.removeEventListener(type, stop)
    }
    for (const type of touches) scroller.addEventListener(type, stop, { passive: true })
    return stop
  }, [start])

  // Follow the tail while the reader has not scrolled away from it.
  useLayoutEffect(() => {
    if (!isEmpty && parked.current) scrollToBottom('auto')
  }, [isEmpty, structuralTurns.length, streamed, outgoing, replacing, scrollToBottom])

  return {
    scrollRef,
    columnRef,
    dock,
    showJump,
    scrollToBottom,
    handleScroll,
    parkAtBottom,
    focusComposer,
    floor,
    start,
  }
}
