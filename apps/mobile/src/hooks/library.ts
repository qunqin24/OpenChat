import AsyncStorage from '@react-native-async-storage/async-storage'
import type { LibraryFile } from '@openchat/api-client'
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { downloadAsync } from 'expo-file-system/legacy'
import * as Sharing from 'expo-sharing'
import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'

import { markRemoved, withoutFile, type LibraryFilter, type LibraryPages } from '@openchat/chat-core/library'
import { queryKeys } from '@openchat/chat-core/query-keys'
import type { TranscriptPages } from '@openchat/chat-core/transcript-pages'

import { api, unwrap } from '@/lib/api'
import { cachePath, onServer } from '@/lib/upload'

// The library's data, as the web's hooks/use-library.ts.

/** The person's sent files, newest first; fetched afresh each visit, as the links in them are signed and expire. */
export function useLibraryFiles(search: string, filter: LibraryFilter) {
  return useInfiniteQuery({
    queryKey: queryKeys.library.list(search, filter),
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ signal, pageParam }) =>
      unwrap(
        await api.GET('/files', {
          params: { query: { limit: 60, cursor: pageParam, ...(search ? { search } : {}), ...(filter !== 'all' ? { type: filter } : {}) } },
          signal,
        }),
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    placeholderData: (previous) => previous,
    staleTime: 0,
    gcTime: 5 * 60_000,
  })
}

/** Deletes a file for good; the library, a cached transcript and the storage meter forget it. */
export function useDeleteFile() {
  const queryClient = useQueryClient()
  return useMutation({
    meta: { silent: true },
    mutationFn: async (file: LibraryFile) => unwrap(await api.DELETE('/files/{fileId}', { params: { path: { fileId: file.id } } })),
    onSuccess: (_data, file) => {
      queryClient.setQueriesData<LibraryPages>({ queryKey: queryKeys.library.all }, (held) => withoutFile(held, file.id))
      queryClient.setQueryData<TranscriptPages>(queryKeys.messages.list(file.conversationId), (held) => markRemoved(held, file.id))
      void queryClient.invalidateQueries({ queryKey: queryKeys.storage })
    },
  })
}

/** Fetches a sent file and hands it to the system, which offers to save it, send it on or open it. */
export async function shareFile(file: { id: string; filename: string; contentType: string }) {
  const link = unwrap(await api.GET('/files/{fileId}/download', { params: { path: { fileId: file.id } } }))
  const { uri, status } = await downloadAsync(onServer(link.url), cachePath(file.id, file.filename))
  if (status < 200 || status >= 300) throw new Error(`file ${status}`)
  await Sharing.shareAsync(uri, { mimeType: file.contentType, dialogTitle: file.filename })
}

/** `value`, once it has stopped changing for `delay` ms. */
export function useDebounced<T>(value: T, delay: number): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return settled
}

/** Grid or list, kept on this device as the web keeps it. */
export const useLibraryView = create<{ view: 'grid' | 'list'; setView: (view: 'grid' | 'list') => void }>()(
  persist((set) => ({ view: 'grid', setView: (view) => set({ view }) }), {
    name: 'openchat.library',
    storage: createJSONStorage(() => AsyncStorage),
  }),
)
