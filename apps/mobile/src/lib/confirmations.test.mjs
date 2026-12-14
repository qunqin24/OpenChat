import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  browserActionKey,
  browserReasonKey,
  CONFIRM_FOLD_AT,
  confirmationErrorKey,
  formatConfirmationArg,
} from './confirmations.ts'

describe('confirmationErrorKey', () => {
  it('maps confirmation_gone error code to the gone message key', () => {
    assert.equal(confirmationErrorKey({ code: 'confirmation_gone' }), 'plugins.confirm.gone')
  })

  it('falls back to generic failure key for other errors', () => {
    assert.equal(confirmationErrorKey({ code: 'internal' }), 'plugins.confirm.failed')
    assert.equal(confirmationErrorKey(new Error('network')), 'plugins.confirm.failed')
    assert.equal(confirmationErrorKey(null), 'plugins.confirm.failed')
  })
})

describe('formatConfirmationArg', () => {
  it('keeps short strings plain and unfolded', () => {
    const res = formatConfirmationArg('hello world')
    assert.equal(res.isJson, false)
    assert.equal(res.folded, false)
    assert.equal(res.text, 'hello world')
    assert.equal(res.preview, 'hello world')
  })

  it('pretty-prints objects as JSON and folds long values with an ellipsis', () => {
    const long = 'a'.repeat(CONFIRM_FOLD_AT + 20)
    const res = formatConfirmationArg({ body: long })
    assert.equal(res.isJson, true)
    assert.equal(res.folded, true)
    assert.equal(res.preview.length, CONFIRM_FOLD_AT + 1)
    assert.ok(res.preview.endsWith('…'))
    assert.ok(res.text.includes(long))
  })

  it('falls back safely when JSON serialization throws on circular objects', () => {
    const circular = {}
    circular.self = circular
    const res = formatConfirmationArg(circular)
    assert.equal(res.isJson, true)
    assert.equal(res.text, '[object Object]')
  })
})

describe('browser confirmation keys', () => {
  it('accepts known browser reasons and defaults unknown ones to model', () => {
    assert.equal(browserReasonKey('submit'), 'browser.confirm.reason.submit')
    assert.equal(browserReasonKey('password_form'), 'browser.confirm.reason.password_form')
    assert.equal(browserReasonKey('payment'), 'browser.confirm.reason.payment')
    assert.equal(browserReasonKey('words'), 'browser.confirm.reason.words')
    assert.equal(browserReasonKey('unknown_reason'), 'browser.confirm.reason.model')
    assert.equal(browserReasonKey(undefined), 'browser.confirm.reason.model')
  })

  it('resolves known browser actions and returns null for unknown ones', () => {
    assert.equal(browserActionKey('click'), 'browser.confirm.what.click')
    assert.equal(browserActionKey('type'), 'browser.confirm.what.type')
    assert.equal(browserActionKey('press'), 'browser.confirm.what.press')
    assert.equal(browserActionKey('navigate'), null)
    assert.equal(browserActionKey(undefined), null)
  })
})
