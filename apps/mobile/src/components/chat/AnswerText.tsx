import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { StyleSheet, View, type GestureResponderEvent } from 'react-native'

import { compileAnswer } from '@openchat/chat-core/genui/compile'
import { AnswerRuntime } from '@openchat/chat-core/genui/runtime'

import { ChoicesContext, GenUIBlock, InterfaceNodes } from './genui/GenUIBlock'
import { KeepInPlace } from './keep-in-place'
import { Markdown } from './Markdown'

/**
 * An answer's text: prose as Markdown, and the interface written in it as
 * native components (the web's AnswerText.tsx). The answer is one program;
 * its runtime holds what the reader sets, for as long as the answer is drawn.
 */
export function AnswerText({ text, streaming, fresh = false }: { text: string; streaming: boolean; fresh?: boolean }) {
  const [runtime] = useState(() => new AnswerRuntime())
  const { pick } = useContext(ChoicesContext)
  useEffect(() => {
    runtime.connect(pick)
    return () => runtime.connect(undefined)
  }, [runtime, pick])

  const version = useSyncExternalStore(runtime.subscribe, runtime.getVersion)
  const pieces = useMemo(() => compileAnswer(text, streaming), [text, streaming])
  const drawn = useMemo(() => ({ version, ...runtime.render(pieces) }), [runtime, pieces, version])
  const touch = useHeldTouch(runtime, version)

  return (
    <View style={styles.answer} onTouchStart={touch}>
      {pieces.map((piece, i) => {
        switch (piece.kind) {
          case 'markdown':
            return <Markdown key={i} text={piece.text} streaming={streaming && i === pieces.length - 1} fresh={fresh} />
          case 'ui':
            return <GenUIBlock key={i} source={piece.source} complete={piece.complete} />
          case 'element':
            return <InterfaceNodes key={i} nodes={drawn.nodes[i] ?? null} source={piece.source} complete={piece.complete} />
          case 'script':
            return null
        }
      })}
    </View>
  )
}

/**
 * Keeps the control being used under the finger. What it changes may be drawn
 * below it - a quiz's verdict, the next step - and the transcript, held at its
 * foot, would push the control up and out of view. So where the touch landed
 * is measured before and after the answer is drawn again, and the difference
 * given back to the list.
 */
function useHeldTouch(runtime: AnswerRuntime, version: number) {
  const { shift } = useContext(KeepInPlace)
  const touched = useRef<GestureResponderEvent['target'] | null>(null)
  const before = useRef<number | null>(null)
  // Called as the state changes, ahead of the drawing.
  useEffect(
    () =>
      runtime.subscribe(() => {
        before.current = topOf(touched.current)
      }),
    [runtime],
  )
  useLayoutEffect(() => {
    const was = before.current
    before.current = null
    const is = topOf(touched.current)
    // One no longer on the page has nowhere to be held.
    // A frame on: the list cannot be scrolled past its old end until the new
    // drawing is on the screen.
    if (was !== null && is !== null) requestAnimationFrame(() => shift(was - is))
  }, [version, shift])
  return (event: GestureResponderEvent) => {
    touched.current = event.target
  }
}

function topOf(target: unknown): number | null {
  const element = target as { isConnected?: boolean; getBoundingClientRect?: () => { y: number } } | null
  return element?.isConnected && element.getBoundingClientRect ? element.getBoundingClientRect().y : null
}

const styles = StyleSheet.create({
  answer: { gap: 12 },
})
