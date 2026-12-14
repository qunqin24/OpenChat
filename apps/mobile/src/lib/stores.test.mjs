import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { useShared } from './shared.ts'
import { useShownConversation } from './shown.ts'
import { useSubagentPanel } from './subagent-panel.ts'
import { toast, useToasts } from './toast.ts'

describe('useShared', () => {
  it('stores shared payload and clears it on take()', () => {
    const payload = { text: 'hello from share sheet', files: [] }
    useShared.getState().put(payload)
    assert.deepEqual(useShared.getState().shared, payload)

    const taken = useShared.getState().take()
    assert.deepEqual(taken, payload)
    assert.equal(useShared.getState().shared, null)
    assert.equal(useShared.getState().take(), null)
  })
})

describe('useShownConversation', () => {
  it('tracks the currently shown conversation id', () => {
    useShownConversation.getState().set('conv-1')
    assert.equal(useShownConversation.getState().id, 'conv-1')
    useShownConversation.getState().set(undefined)
    assert.equal(useShownConversation.getState().id, undefined)
  })
})

describe('useSubagentPanel', () => {
  it('opens for a conversation, switches selection, and resets cleanly on close', () => {
    useSubagentPanel.getState().open('conv-2', 'sub-1')
    assert.equal(useSubagentPanel.getState().conversationId, 'conv-2')
    assert.equal(useSubagentPanel.getState().selected, 'sub-1')

    useSubagentPanel.getState().select('sub-2')
    assert.equal(useSubagentPanel.getState().selected, 'sub-2')

    useSubagentPanel.getState().close()
    assert.equal(useSubagentPanel.getState().conversationId, null)
    assert.equal(useSubagentPanel.getState().selected, null)
  })
})

describe('useToasts', () => {
  it('keeps one active toast at a time and dismisses it after timeout', () => {
    const timers = []
    const origSetTimeout = globalThis.setTimeout
    globalThis.setTimeout = (fn) => {
      timers.push(fn)
      return 0
    }
    try {
      toast.info('first')
      assert.equal(useToasts.getState().toasts.length, 1)
      assert.equal(useToasts.getState().toasts[0]?.text, 'first')
      assert.equal(useToasts.getState().toasts[0]?.tone, 'info')

      toast.error('second', 'req-123')
      assert.equal(useToasts.getState().toasts.length, 1)
      assert.equal(useToasts.getState().toasts[0]?.text, 'second')
      assert.equal(useToasts.getState().toasts[0]?.detail, 'req-123')
      assert.equal(useToasts.getState().toasts[0]?.tone, 'error')

      // First timer belongs to the replaced toast and must not dismiss the newer one.
      timers[0]()
      assert.equal(useToasts.getState().toasts.length, 1)
      // Second timer dismisses the active toast.
      timers[1]()
      assert.equal(useToasts.getState().toasts.length, 0)
    } finally {
      globalThis.setTimeout = origSetTimeout
    }
  })
})
