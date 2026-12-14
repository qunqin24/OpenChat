import type { SystemSettings } from '@openchat/api-client'

const periods = ['deletedRetentionDays', 'unsentUploadHours', 'orphanFileHours', 'auditLogRetentionDays'] as const
type Retention = Pick<SystemSettings, (typeof periods)[number]>

/** Omit unchanged periods so saving another field cannot re-enable a stale audit policy. */
export function retentionChange(saved: Retention, next: Retention) {
  const patch: Partial<Retention> = {}
  for (const key of periods) {
    if (next[key] !== saved[key]) patch[key] = next[key]
  }
  const days = patch.auditLogRetentionDays
  const confirm = days !== undefined && days > 0 && (saved.auditLogRetentionDays === 0 || days < saved.auditLogRetentionDays)
  return { patch, confirm }
}
