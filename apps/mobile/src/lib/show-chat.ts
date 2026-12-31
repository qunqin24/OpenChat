import { router } from 'expo-router'

/**
 * The chat, from wherever the reader is: on a conversation (`id`) or a new
 * one. What lies over the chat goes first, then its address changes. Not in
 * one `dismissTo` with the address: that leaves a chat already there on the
 * conversation it had. `n` tells the chat it was asked for, not swiped back
 * to, so it puts its drawer away.
 */
export function showChat(id?: string) {
  if (router.canDismiss()) router.dismissTo('/')
  router.navigate({ pathname: '/', params: { ...(id ? { id } : {}), n: String(Date.now()) } })
}
