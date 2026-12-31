import { answerQuote, MAX_QUOTES } from '@openchat/chat-core/document-selection'

import { useDocumentQuote } from './documents'

/**
 * A passage of an answer, added to those already quoted for this
 * conversation's next message; a writing block's request, or another
 * conversation's quotes, give way (the web's document-quote-store `add`).
 */
export function addAnswerQuote(conversationId: string, passage: string) {
  const quote = { ...answerQuote(passage), conversationId }
  useDocumentQuote.setState(({ quotes }) => ({
    quotes: [...quotes.filter((q) => q.conversationId === conversationId && !q.documentId && q.passage !== quote.passage), quote].slice(-MAX_QUOTES),
  }))
}
