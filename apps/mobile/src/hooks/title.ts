import type { Conversation } from '@openchat/api-client'
import { useMutation, useQueryClient } from '@tanstack/react-query'

import { queryKeys } from '@openchat/chat-core/query-keys'

import { api, unwrap } from '@/lib/api'

/**
 * Names a conversation from what it is about, as the web's useGenerateTitle:
 * the server has the task model read its latest exchanges and renames it.
 * Takes as long as the model does.
 */
export function useGenerateTitle() {
  const queryClient = useQueryClient()
  return useMutation({
    meta: { silent: true },
    mutationFn: async (conversationId: string) =>
      unwrap(await api.POST('/conversations/{conversationId}/title', { params: { path: { conversationId } } })),
    onSuccess: (conversation: Conversation) => {
      queryClient.setQueryData(queryKeys.conversations.detail(conversation.id), conversation)
      // The pins are under the list's key.
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversations.list() })
      void queryClient.invalidateQueries({ queryKey: [...queryKeys.conversations.all, 'search'] })
    },
  })
}
