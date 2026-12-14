import { lazy, Suspense } from 'react'

import { ChunkBoundary } from '@/components/StaleChunk'
import type { ChatSidePanelsState } from '@/hooks/use-chat-side-panels'
import PanelResizer from './PanelResizer'

const TraceView = lazy(() => import('./TraceView'))
const DocumentPanel = lazy(() => import('./DocumentPanel'))
const SubagentPanel = lazy(() => import('./SubagentPanel'))
const FilePanel = lazy(() => import('./FilePanel'))

/**
 * Renders whichever lazy-loaded side panel is currently active alongside the
 * drag resizer. Each panel sits in its own ChunkBoundary + Suspense so loading
 * heavy editor or trace chunks never blocks the chat view.
 */
export function ChatSidePanels({
  conversationId,
  running,
  panels,
}: {
  conversationId?: string
  running: boolean
  panels: ChatSidePanelsState
}) {
  return (
    <>
      {panels.tracing && conversationId && (
        <ChunkBoundary fallback={null}>
          <Suspense fallback={null}>
            <TraceView conversationId={conversationId} running={running} />
          </Suspense>
        </ChunkBoundary>
      )}
      {panels.docOpen && panels.documentId && (
        <ChunkBoundary fallback={null}>
          <Suspense fallback={null}>
            <DocumentPanel key={panels.documentId} documentId={panels.documentId} />
          </Suspense>
        </ChunkBoundary>
      )}
      {panels.agentsOpen && conversationId && (
        <ChunkBoundary fallback={null}>
          <Suspense fallback={null}>
            <SubagentPanel conversationId={conversationId} />
          </Suspense>
        </ChunkBoundary>
      )}
      {panels.fileOpen && panels.file && (
        <ChunkBoundary fallback={null}>
          <Suspense fallback={null}>
            <FilePanel key={panels.file.id} file={panels.file} />
          </Suspense>
        </ChunkBoundary>
      )}
      {panels.beside && !panels.docFullRaw && <PanelResizer width={panels.panelWidth} onChange={panels.resizePanel} />}
    </>
  )
}
