import { useCallback, useState } from 'react'

import { loadPanelWidth, savePanelWidth } from '@/lib/panel-width'
import { useDocumentPanel } from '@/stores/document-panel-store'
import { useFilePanel } from '@/stores/file-panel-store'
import { useSubagentPanel } from '@/stores/subagent-panel-store'

/**
 * Computes which side panels (admin trace view, writing-block document panel,
 * sub-agent panel, text file reader) are open for the current conversation and
 * persists the user's dragged panel width.
 */
export function useChatSidePanels({
  conversationId,
  temporaryMode,
  isAdmin,
  requestTraces,
  subagentsEnabled,
}: {
  conversationId?: string
  temporaryMode: boolean
  isAdmin: boolean
  requestTraces: boolean
  subagentsEnabled: boolean
}) {
  // The 轨迹 tab an administrator opened instead of the transcript.
  const [traceOpen, setTraceOpen] = useState(false)
  const traceable = Boolean(conversationId) && !temporaryMode && isAdmin && requestTraces
  const tracing = traceable && traceOpen

  // A writing block of this conversation open beside the chat.
  const panel = useDocumentPanel()
  const docOpen = Boolean(conversationId) && panel.conversationId === conversationId && panel.documentId !== null
  // Or its sub-agents, in the same place (one or the other).
  const subagentPanel = useSubagentPanel()
  const subagentsOn = Boolean(conversationId) && subagentsEnabled
  const agentsOpen = subagentsOn && subagentPanel.conversationId === conversationId
  // A text file someone sent, read beside the chat.
  const filePanel = useFilePanel()
  const fileOpen = Boolean(conversationId) && filePanel.conversationId === conversationId && filePanel.file !== null

  const beside = (docOpen && !panel.closing) || agentsOpen || fileOpen
  const docFull = docOpen && !panel.closing && panel.full

  // How wide the person dragged the panel; null is its default width.
  const [panelWidth, setPanelWidth] = useState(loadPanelWidth)
  const resizePanel = useCallback((width: number | null) => {
    setPanelWidth(width)
    savePanelWidth(width)
  }, [])

  return {
    traceable,
    tracing,
    setTraceOpen,
    subagentsOn,
    docOpen,
    docFull,
    docFullRaw: docOpen && panel.full,
    documentId: panel.documentId,
    agentsOpen,
    fileOpen,
    file: filePanel.file,
    beside,
    panelWidth,
    resizePanel,
  }
}

export type ChatSidePanelsState = ReturnType<typeof useChatSidePanels>
