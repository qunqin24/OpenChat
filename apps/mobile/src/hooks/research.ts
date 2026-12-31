import { isOpenChatError } from '@openchat/api-client'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import * as Crypto from 'expo-crypto'
import { useTranslation } from 'react-i18next'

import { refusalOf } from '@openchat/chat-core/moderation-refusal'
import { queryKeys } from '@openchat/chat-core/query-keys'
import { sendErrorKey, type RunChoice } from '@openchat/chat-core/send'

import { api, unwrap } from '@/lib/api'
import { useChatStore } from '@/lib/store'
import { toast } from '@/lib/toast'
import { refreshNewestMessages } from './messages'

/**
 * What the person does with a deep research's plan, as the web's
 * useResearchPlan: start it, have it revised with their words, or cancel it.
 * Starting and revising start a run; cancelling only writes the result, which
 * the transcript is fetched again for.
 */
export function useResearchPlan(conversationId: string) {
  const { t } = useTranslation()
  const startRun = useChatStore((s) => s.startRun)
  const queryClient = useQueryClient()

  return useMutation({
    meta: { silent: true },
    mutationFn: async ({
      callId,
      decision,
      feedback,
      model,
      reasoningEffort,
    }: Pick<RunChoice, 'model' | 'reasoningEffort'> & { callId: string; decision: 'start' | 'revise' | 'cancel'; feedback?: string }) =>
      unwrap(
        await api.POST('/conversations/{conversationId}/research-plans/{callId}', {
          params: { path: { conversationId, callId } },
          body: {
            decision,
            requestId: Crypto.randomUUID(),
            ...(feedback ? { feedback } : {}),
            ...(model ? { model } : {}),
            ...(reasoningEffort ? { reasoningEffort } : {}),
          },
        }),
      ),
    onSuccess: (response, { decision }) => {
      if (response.run) startRun(conversationId, response.run, response.message, [response.result])
      else void refreshNewestMessages(queryClient, conversationId).catch(() => undefined)
      // The month's allowance changes with a start.
      if (decision === 'start') void queryClient.invalidateQueries({ queryKey: queryKeys.features })
    },
    onError: (error) => {
      if (isOpenChatError(error) && error.status === 401) return
      if (refusalOf(error)) return toast.error(t('chat.send-error.content_blocked'))
      const id = isOpenChatError(error) ? error.requestId : undefined
      toast.error(t(sendErrorKey(error)), id ? t('chat.error-id', { id }) : undefined)
    },
  })
}
