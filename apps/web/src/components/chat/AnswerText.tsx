import { useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react'

import { compileAnswer } from '@openchat/chat-core/genui/compile'
import { AnswerRuntime } from '@openchat/chat-core/genui/runtime'

import { ChoicesContext } from './genui/choices-context'
import GenUIBlock, { InterfaceNodes } from './genui/GenUIBlock'
import { Markdown } from './MarkdownText'

/**
 * What the model said: Markdown, with the interface it wrote in it drawn as
 * components where they sit - including one still being written at the end of
 * a stream. The answer, and the words it said on its way, inside the process
 * (ToolActivity): either may hold an interface. `fresh`: it began while the
 * reader watched (`Markdown`).
 *
 * The answer is one program (chat-core's genui/compile and genui/runtime): its
 * runtime holds what the reader sets, for as long as the answer is drawn.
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
  if (import.meta.env.DEV && !streaming && drawn.issues.length > 0) console.debug('[genui]', drawn.issues)

  return pieces.map((piece, i) => {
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
  })
}
