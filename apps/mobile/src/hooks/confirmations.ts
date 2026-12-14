import { useMutation } from '@tanstack/react-query'

import { api, unwrap } from '@/lib/api'
import type { ConfirmationDecision } from '@/lib/confirmations'

/**
 * Sends the user's decision for a pending plugin call or browser action
 * waiting inside an active run (`POST /conversations/{id}/plugin-confirmations/{cid}`).
 * The run resumes automatically and updates the card via its event stream.
 */
export function useAnswerPluginConfirmation(conversationId: string) {
  return useMutation({
    meta: { silent: true },
    mutationFn: async ({ confirmationId, decision }: { confirmationId: string; decision: ConfirmationDecision }) =>
      unwrap(
        await api.POST('/conversations/{conversationId}/plugin-confirmations/{confirmationId}', {
          params: { path: { conversationId, confirmationId } },
          body: { decision },
        }),
      ),
  })
}
