import { describe, expect, it } from 'vitest'

import { retentionChange } from './retention'

const settings = { deletedRetentionDays: 30, unsentUploadHours: 24, orphanFileHours: 24, auditLogRetentionDays: 0 }

describe('audit retention', () => {
  it('leaves the audit setting out when only uploads change', () => {
    const saved = { ...settings, auditLogRetentionDays: 90 }
    expect(retentionChange(saved, { ...saved, unsentUploadHours: 12 })).toEqual({
      patch: { unsentUploadHours: 12 },
      confirm: false,
    })
  })

  it.each([
    [0, 90, true],
    [90, 30, true],
    [30, 90, false],
    [90, 0, false],
  ] as const)('changing %i to %i days requires confirmation = %s', (from, to, confirm) => {
    expect(retentionChange({ ...settings, auditLogRetentionDays: from }, { ...settings, auditLogRetentionDays: to })).toEqual({
      patch: { auditLogRetentionDays: to },
      confirm,
    })
  })
})
