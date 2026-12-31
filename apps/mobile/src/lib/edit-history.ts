// Undo and redo for the writing block's editor. A programmatic change to a
// field drops Android's own undo, and the formatting bar makes such changes.

export interface Step {
  text: string
  start: number
  end: number
}

export interface History {
  past: Step[]
  future: Step[]
  /** The text the last change left: where it no longer matches, another writer got in and the history is void. */
  text: string | null
  at: number
  typing: boolean
}

export const noHistory: History = { past: [], future: [], text: null, at: 0, typing: false }

/** Typing with less than this between keys is one step. */
const RUN_MS = 800
const KEPT = 100

/** Notes a change from `before` to `after`; `typing` runs into the step before it. */
export function record(history: History, before: Step, after: string, now: number, typing: boolean): History {
  if (before.text === after) return history
  const same = history.text === before.text
  const run = same && typing && history.typing && history.past.length > 0 && now - history.at < RUN_MS
  const past = same ? history.past : []
  return { past: run ? past : [...past, before].slice(-KEPT), future: [], text: after, at: now, typing }
}

export const canUndo = (history: History, text: string) => history.text === text && history.past.length > 0
export const canRedo = (history: History, text: string) => history.text === text && history.future.length > 0

export function undo(history: History, current: Step): { history: History; step: Step } | null {
  if (!canUndo(history, current.text)) return null
  const step = history.past.at(-1)!
  return { step, history: { past: history.past.slice(0, -1), future: [...history.future, current], text: step.text, at: 0, typing: false } }
}

export function redo(history: History, current: Step): { history: History; step: Step } | null {
  if (!canRedo(history, current.text)) return null
  const step = history.future.at(-1)!
  return { step, history: { past: [...history.past, current], future: history.future.slice(0, -1), text: step.text, at: 0, typing: false } }
}
