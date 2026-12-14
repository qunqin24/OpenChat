import i18next from 'i18next'
import { describe, expect, it } from 'vitest'

import zh from '../locales/zh/common.json'
import { browserProgressOf, browserStepLabel, targetName } from './browser-tool'

const i18n = i18next.createInstance()
void i18n.init({ lng: 'zh', resources: { zh: { common: zh } }, defaultNS: 'common', interpolation: { escapeValue: false } })
const tr = i18n.t.bind(i18n) as Parameters<typeof browserStepLabel>[0]

describe('browserProgressOf', () => {
  it('prefers completed result details over live progress', () => {
    const details = { action: 'click', status: 'done', site: 'example.com' }
    const progress = { action: 'click', status: 'waiting', site: 'example.com', confirmationId: 'c1' }
    expect(browserProgressOf(details, progress)).toEqual(details)
  })

  it('falls back to live progress when details are absent or malformed', () => {
    const progress = { action: 'click', status: 'waiting', site: 'example.com', confirmationId: 'c1' }
    expect(browserProgressOf(undefined, progress)).toEqual(progress)
    expect(browserProgressOf({ wrong: true }, progress)).toEqual(progress)
    expect(browserProgressOf(null, { status: 'waiting' })).toBeNull()
  })
})

describe('targetName', () => {
  it('extracts quoted accessible names and unescapes quotes', () => {
    expect(targetName('button "Send"')).toBe('Send')
    expect(targetName('link "Say \\"hi\\""')).toBe('Say "hi"')
  })

  it('falls back to the raw string or empty when absent', () => {
    expect(targetName('textbox')).toBe('textbox')
    expect(targetName(undefined)).toBe('')
  })
})

describe('browserStepLabel', () => {
  it('describes a confirmation wait using the site name', () => {
    const label = browserStepLabel(
      tr,
      { action: 'click' },
      { action: 'click', status: 'waiting', site: 'shop.example.com', confirmationId: 'c1' },
      true,
    )
    expect(label).toContain('shop.example.com')
  })

  it('distinguishes running vs finished actions and scroll directions', () => {
    const opening = browserStepLabel(tr, { action: 'open', url: 'https://docs.example.com/guide' }, null, true)
    const opened = browserStepLabel(tr, { action: 'open', url: 'https://docs.example.com/guide' }, null, false)
    expect(opening).toContain('docs.example.com')
    expect(opened).toContain('docs.example.com')
    expect(opening).not.toBe(opened)

    const up = browserStepLabel(tr, { action: 'scroll', direction: 'up' }, null, false)
    const down = browserStepLabel(tr, { action: 'scroll', direction: 'down' }, null, false)
    expect(up).not.toBe(down)
  })
})
