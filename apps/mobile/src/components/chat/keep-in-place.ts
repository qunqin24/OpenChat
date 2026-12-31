import { createContext, useContext, useRef, type ComponentRef } from 'react'
import type { View } from 'react-native'

/**
 * Keeping what the reader tapped where it was. The transcript is an inverted
 * list held at its foot: a part of an answer that grows when opened - the
 * steps, the thinking, the rest of a code block - would otherwise push
 * everything above it up, the tapped line out of view with it. ChatView
 * provides both; elsewhere nothing is held.
 */
export const KeepInPlace = createContext<{
  /** Scrolls by a change already drawn. A frame of the change shows before it is made good. */
  shift: (delta: number) => void
  /** Makes `change`, which alters the height of the part `at`, with all that is above it held still in every frame. */
  hold: (at: unknown, change: () => void) => void
}>({ shift: () => undefined, hold: (_at, change) => change() })

/** For a part that opens and closes: lay the ref on it, and make the change that opens it through the function. */
export function useKeepInPlace() {
  const { hold } = useContext(KeepInPlace)
  const ref = useRef<ComponentRef<typeof View>>(null)
  return [ref, (make: () => void) => hold(ref.current, make)] as const
}

/** As much of an element (React Native's DOM-like nodes) as finding a row takes. */
interface Node {
  parentElement: Node | null
  children: ArrayLike<Node>
  childElementCount: number
}

/**
 * Which of the scrolled content's native views comes after the row `at` is in:
 * in an inverted list, the row above it. Null when `at` is not in the list.
 * The spacers a list keeps in place of rows it has not drawn are left out, as
 * they are of the native views: they hold nothing, so no view is made of them.
 */
export function rowAbove(at: unknown, scroll: unknown): number | null {
  let row = at as Node | null
  while (row && row.parentElement?.parentElement !== scroll) row = row.parentElement
  if (!row?.parentElement || !scroll) return null
  let views = 0
  for (const sibling of Array.from(row.parentElement.children)) {
    if (sibling === row) return views + 1
    if (sibling.childElementCount > 0) views++
  }
  return null
}
