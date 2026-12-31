import type { Plugin, PluginList } from '@openchat/api-client'
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { AppState, Linking } from 'react-native'

import { queryKeys } from '@openchat/chat-core/query-keys'
import { isHttpUrl } from '@openchat/chat-core/urls'

import { api, unwrap } from '@/lib/api'

// Plugins, as the web's hooks/use-plugins.ts. Failures are said in the
// plugin's own sheet, so none of these mutations speaks for itself.

/** The plugins the person may install, featured first; asked again when the app comes back to the front. */
export function usePlugins() {
  const query = useQuery({
    queryKey: queryKeys.plugins.list(),
    queryFn: async ({ signal }) => unwrap(await api.GET('/plugins', { signal })),
  })
  // A sign-in or a token fetched in the browser ends outside the app.
  const { refetch } = query
  useEffect(() => {
    const watch = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refetch()
    })
    return () => watch.remove()
  }, [refetch])
  return query
}

function change(queryClient: QueryClient, id: string, next: (held: Plugin) => Plugin) {
  queryClient.setQueryData<PluginList>(queryKeys.plugins.list(), (held) =>
    held && { ...held, items: held.items.map((item) => (item.id === id ? next(item) : item)) },
  )
}

export function useInstallPlugin() {
  const queryClient = useQueryClient()
  return useMutation({
    meta: { silent: true },
    mutationFn: async (id: string) => unwrap(await api.POST('/plugins/{pluginId}/install', { params: { path: { pluginId: id } } })),
    onSuccess: (plugin) => change(queryClient, plugin.id, (held) => ({ ...held, installed: true })),
  })
}

/** Starts connecting the person's own account: the sign-in happens in the system's browser. */
export function useConnectPlugin() {
  return useMutation({
    meta: { silent: true },
    mutationFn: async (id: string) => {
      const { authorizeUrl } = unwrap(await api.POST('/plugins/{pluginId}/connect', { params: { path: { pluginId: id } } }))
      if (!isHttpUrl(authorizeUrl)) throw new Error('not a web address')
      await Linking.openURL(authorizeUrl)
    },
  })
}

/** Connects with the person's own token, which the server tries and keeps; nothing of it stays here. */
export function useSetPluginToken() {
  const queryClient = useQueryClient()
  return useMutation({
    meta: { silent: true },
    // The token is a variable of the mutation: dropped from the cache as soon as nothing watches it.
    gcTime: 0,
    mutationFn: async ({ id, token }: { id: string; token: string }) =>
      unwrap(await api.PUT('/plugins/{pluginId}/token', { params: { path: { pluginId: id } }, body: { token } })),
    onSuccess: (plugin) => change(queryClient, plugin.id, () => plugin),
  })
}

export function useUninstallPlugin() {
  const queryClient = useQueryClient()
  return useMutation({
    meta: { silent: true },
    mutationFn: async (id: string) => {
      unwrap(await api.DELETE('/plugins/{pluginId}/install', { params: { path: { pluginId: id } } }))
      return id
    },
    onSuccess: (id) => change(queryClient, id, (held) => ({ ...held, installed: false, needsReconnect: false })),
  })
}
