import { create } from 'zustand'

import { chatStateCreator, initialChatState, type ChatState } from '@openchat/chat-core/chat-store'

import { useDocumentQuote } from './documents'
import { usePictureRefs } from './picture-refs'

/** Live runs, the outbox and redos (chat-core/chat-store.ts), this app's own copy. */
export const useChatStore = create<ChatState>()(chatStateCreator)

/** Forgets everything the last account had going, on signing out or in as someone else. */
export function resetChatStore() {
  useChatStore.setState(initialChatState)
  // What was picked for a message not yet sent: passages of theirs, pictures of theirs.
  useDocumentQuote.setState({ quotes: [] })
  usePictureRefs.getState().clear()
}
