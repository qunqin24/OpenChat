import { OpenChatError, type ConversationEvent, type MessagePage } from '@openchat/api-client'
import { QueryClient } from '@tanstack/query-core'
import { describe, expect, it, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'

import { chatStateCreator, type ChatState } from './chat-store'
import { followConversation, type FollowOptions } from './conversation-follow'
import { queryKeys } from './query-keys'
import { finishRedo } from './send'
import { assistant, batch, id, run, user } from './testing'
import type { TranscriptPages } from './transcript-pages'

const conversationId = id('conv')

/** A connection that yields `events` and then stays open until aborted. */
function connection(events: ConversationEvent[]) {
  return async function* (signal: AbortSignal) {
    yield* events
    await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()))
  }
}

function setup(over: Partial<FollowOptions> = {}) {
  const queryClient = new QueryClient()
  const store = createStore<ChatState>()(chatStateCreator)
  const controller = new AbortController()
  const options: FollowOptions = {
    conversationId,
    controller,
    events: connection([]),
    queryClient,
    store,
    fetchNewest: async () => ({ items: [], olderCursor: null }),
    leave: vi.fn(),
    unauthorized: vi.fn(),
    wait: () => Promise.resolve(),
    ...over,
  }
  return { queryClient, store, controller, options, done: followConversation(options) }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('followConversation', () => {
  it('hands a finished run over: the list holds its rows before the live copy goes', async () => {
    const r = run('r1')
    const q = user('q')
    const a = assistant('a', r.id)
    const finished = { ...r, status: 'completed' as const }
    const fresh: MessagePage = { items: [q, a], olderCursor: null }
    const { queryClient, store, controller, done } = setup({
      events: connection([
        { type: 'snapshot', messages: [] },
        batch(r, 2, [{ type: 'run_started', run: r, message: q }]),
        batch(r, 3, [{ type: 'message_appended', message: a }]),
        batch(r, 4, [{ type: 'run_finished', run: finished }]),
      ]),
      fetchNewest: async () => fresh,
    })
    await tick()
    await tick()
    expect(queryClient.getQueryData<TranscriptPages>(queryKeys.messages.list(conversationId))?.pages[0]).toEqual(fresh)
    expect(store.getState().live[conversationId]?.run ?? null).toBeNull()
    controller.abort()
    await done
  })

  it('keeps the finished answer when an earlier transcript refresh returns last', async () => {
    const r = run('regenerate')
    const q = user('q')
    const a = assistant('a', r.id)
    const fresh: MessagePage = { items: [q, a], olderCursor: null }
    let finishEarlier!: (p: MessagePage) => void
    const earlier = new Promise<MessagePage>((resolve) => {
      finishEarlier = resolve
    })
    const fetchNewest = vi.fn<FollowOptions['fetchNewest']>().mockReturnValueOnce(earlier).mockResolvedValue(fresh)
    const { queryClient, store, controller, done } = setup({
      events: connection([
        { type: 'snapshot', messages: [] },
        batch(r, 1, [{ type: 'run_started', run: r, message: q }, { type: 'transcript_changed' }]),
        batch(r, 2, [
          { type: 'message_appended', message: a },
          { type: 'run_finished', run: { ...r, status: 'completed' } },
        ]),
      ]),
      fetchNewest,
    })
    await tick()
    finishEarlier({ items: [q], olderCursor: null })
    await tick()
    controller.abort()
    await done
    const data = queryClient.getQueryData<TranscriptPages>(queryKeys.messages.list(conversationId))
    expect(data?.pages[0]?.items.map((m) => m.id)).toEqual([q.id, a.id])
    expect(store.getState().live[conversationId]?.run ?? null).toBeNull()
  })

  it('keeps the handed-over answer when a late regenerate POST response arrives after SSE finished', async () => {
    const r = run('regenerate-late-post')
    const q = user('q')
    const a = assistant('a', r.id)
    const fresh: MessagePage = { items: [q, a], olderCursor: null }
    const { queryClient, store, controller, done } = setup({
      events: connection([
        { type: 'snapshot', messages: [] },
        batch(r, 1, [{ type: 'run_started', run: r, message: q }, { type: 'transcript_changed' }]),
        batch(r, 2, [
          { type: 'message_appended', message: a },
          { type: 'run_finished', run: { ...r, status: 'completed' } },
        ]),
      ]),
      fetchNewest: async () => fresh,
    })
    store.getState().redo(conversationId, { after: q.id })
    await tick()
    await tick()
    // The POST response returns only after SSE already finished and settled.
    finishRedo(queryClient, store, conversationId, { after: q.id }, r, q)
    controller.abort()
    await done
    const data = queryClient.getQueryData<TranscriptPages>(queryKeys.messages.list(conversationId))
    expect(data?.pages[0]?.items.map((m) => m.id)).toEqual([q.id, a.id])
    expect(store.getState().live[conversationId]?.run ?? null).toBeNull()
  })

  it('ignores an in-flight refresh that resolves after following is aborted', async () => {
    const r = run('aborted')
    const q = user('q')
    let finishFetch!: (p: MessagePage) => void
    const pending = new Promise<MessagePage>((resolve) => {
      finishFetch = resolve
    })
    const { queryClient, controller, done } = setup({
      events: connection([
        { type: 'snapshot', messages: [] },
        batch(r, 1, [{ type: 'run_started', run: r, message: q }, { type: 'transcript_changed' }]),
      ]),
      fetchNewest: () => pending,
    })
    await tick()
    controller.abort()
    await done
    queryClient.clear()
    finishFetch({ items: [q], olderCursor: null })
    await tick()
    expect(queryClient.getQueryData(queryKeys.messages.list(conversationId))).toBeUndefined()
  })

  it('leaves a conversation deleted elsewhere, and stops', async () => {
    const r = run('r1')
    const leave = vi.fn()
    const { done, controller } = setup({
      events: connection([{ type: 'snapshot', messages: [] }, batch(r, 2, [{ type: 'conversation_deleted' }])]),
      leave,
    })
    await done
    expect(leave).toHaveBeenCalledOnce()
    expect(controller.signal.aborted).toBe(true)
  })

  it('leaves a conversation the server does not know, and stops at a lost session', async () => {
    const notFound = new OpenChatError(404, { code: 'not_found', message: '' })
    const leave = vi.fn()
    await setup({
      events: async function* () {
        yield* []
        throw notFound
      },
      leave,
    }).done
    expect(leave).toHaveBeenCalledOnce()

    const signedOut = new OpenChatError(401, { code: 'unauthorized', message: '' })
    const unauthorized = vi.fn()
    await setup({
      events: async function* () {
        yield* []
        throw signedOut
      },
      unauthorized,
    }).done
    expect(unauthorized).toHaveBeenCalledWith(signedOut)
  })

  it('says once that the account was disabled, and does not reconnect', async () => {
    const disabled = new OpenChatError(403, { code: 'account_disabled', message: '', details: { reason: 'admin', disabledAt: '' } })
    const unauthorized = vi.fn()
    let connections = 0
    await setup({
      events: async function* () {
        connections++
        yield* []
        throw disabled
      },
      unauthorized,
    }).done
    expect(unauthorized).toHaveBeenCalledExactlyOnceWith(disabled)
    expect(connections).toBe(1)
  })

  it('reconnects after a dropped connection, from a fresh snapshot', async () => {
    let connections = 0
    const { controller, done } = setup({
      events: async function* (signal) {
        connections++
        if (connections < 3) throw new Error('dropped')
        yield { type: 'snapshot', messages: [] } as ConversationEvent
        await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()))
      },
    })
    await tick()
    expect(connections).toBe(3)
    controller.abort()
    await done
  })

  it('catches up after reconnecting while idle, and only then', async () => {
    const q = user('q')
    const a = assistant('a', run('r1').id)
    const fresh: MessagePage = { items: [q, a], olderCursor: null }
    const fetchNewest = vi.fn(async () => fresh)
    let connections = 0
    const { queryClient, controller, done } = setup({
      events: async function* (signal) {
        connections++
        // Idle both times; a reply was written elsewhere while the first
        // connection was down.
        yield { type: 'snapshot', messages: [] } as ConversationEvent
        if (connections === 1) throw new Error('dropped')
        await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()))
      },
      fetchNewest,
    })
    await tick()
    await tick()
    expect(connections).toBe(2)
    expect(fetchNewest).toHaveBeenCalledOnce()
    expect(queryClient.getQueryData<TranscriptPages>(queryKeys.messages.list(conversationId))?.pages[0]).toEqual(fresh)
    controller.abort()
    await done
  })
})

it('review - keeps live answer until the latest refresh writes to cache', async () => {
  const r = run('review')
  const q = user('q')
  const a = assistant('a', r.id)
  let finishA!: (p: MessagePage) => void
  let finishB!: (p: MessagePage) => void
  const pA = new Promise<MessagePage>((resolve) => {
    finishA = resolve
  })
  const pB = new Promise<MessagePage>((resolve) => {
    finishB = resolve
  })
  const fetchNewest = vi.fn<FollowOptions['fetchNewest']>().mockReturnValueOnce(pA).mockReturnValueOnce(pB)
  const { queryClient, store, controller, done } = setup({
    events: connection([
      { type: 'snapshot', messages: [] },
      batch(r, 1, [{ type: 'run_started', run: r, message: q }, { type: 'transcript_changed' }]),
      batch(r, 2, [
        { type: 'message_appended', message: a },
        { type: 'run_finished', run: { ...r, status: 'completed' } },
      ]),
    ]),
    fetchNewest,
  })
  await tick()
  expect(fetchNewest).toHaveBeenCalledTimes(2)
  expect(store.getState().live[conversationId]?.run?.messages.map((m) => m.id)).toContain(a.id)
  finishA({ items: [q], olderCursor: null })
  await tick()
  const cached =
    queryClient.getQueryData<TranscriptPages>(queryKeys.messages.list(conversationId))?.pages[0]?.items ?? []
  const live = store.getState().live[conversationId]?.run?.messages ?? []
  finishB({ items: [q, a], olderCursor: null })
  await tick()
  controller.abort()
  await done
  expect([...cached, ...live].map((m) => m.id)).toContain(a.id)
})

it('review - when old POST arrives after a second edit starts its outbox survives', () => {
  const r = run('first')
  const q = user('q')
  const client = new QueryClient()
  const store = createStore<ChatState>()(chatStateCreator)
  store.getState().startRun(conversationId, r, q)
  store
    .getState()
    .applyBatch(conversationId, batch(r, 2, [{ type: 'run_finished', run: { ...r, status: 'completed' } }]))
  store.getState().settle(conversationId, r.id)
  expect(store.getState().finished).toContain(r.id)
  store.getState().redo(conversationId, { from: q.id })
  store.getState().post(conversationId, { content: 'second edit', attachments: [], references: [] })
  finishRedo(client, store, conversationId, { after: q.id }, r, q)
  expect(store.getState().outbox[conversationId]?.content).toBe('second edit')
})

it('keeps the completed reply when an aborted hand-over finishes or a fallback fetched nothing', async () => {
  for (const abort of [false, true]) {
    const r = run('handoff')
    const q = user('q')
    const a = assistant('a', r.id)
    let finish!: () => void
    const pending = new Promise<void>((resolve) => {
      finish = resolve
    })
    const { store, controller, done, queryClient } = setup({
      events: connection([
        { type: 'snapshot', messages: [] },
        batch(r, 1, [{ type: 'run_started', run: r, message: q }]),
        batch(r, 2, [
          { type: 'message_appended', message: a },
          { type: 'run_finished', run: { ...r, status: 'completed' } },
        ]),
      ]),
      fetchNewest: async () => {
        await pending
        if (!abort) throw new Error('offline')
        return { items: [q, a], olderCursor: null }
      },
    })
    await tick()
    if (abort) controller.abort()
    finish()
    await tick()
    controller.abort()
    await done
    expect(queryClient.getQueryData(queryKeys.messages.list(conversationId))).toBeUndefined()
    expect(store.getState().live[conversationId]?.run?.messages.map((m) => m.id)).toContain(a.id)
  }
})
