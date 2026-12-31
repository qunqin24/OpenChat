import { useQuery } from '@tanstack/react-query'

import { queryKeys } from '@openchat/chat-core/query-keys'

import { serverUrl } from '@/config'
import { api, unwrap } from '@/lib/api'

/**
 * What the server read of a linked page (the web's link-preview.ts). It reads
 * only pages the conversation's tool results list; 404 for any other.
 */
export function useLinkPreview(conversationId: string | null, url: string) {
  return useQuery({
    queryKey: queryKeys.linkPreview(conversationId ?? '', url),
    queryFn: async ({ signal }) =>
      unwrap(await api.GET('/conversations/{conversationId}/link-preview', { params: { path: { conversationId: conversationId! }, query: { url } }, signal })),
    enabled: conversationId !== null,
    staleTime: 60 * 60_000,
    retry: false,
  })
}

/** The page's sharing picture, through the server. */
export const linkPreviewImage = (conversationId: string, url: string) =>
  `${serverUrl}/api/v1/conversations/${encodeURIComponent(conversationId)}/link-preview/image?url=${encodeURIComponent(url)}`
