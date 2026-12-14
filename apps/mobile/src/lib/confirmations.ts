/** User decision for a pending plugin or browser confirmation prompt. */
export type ConfirmationDecision = 'allow' | 'always' | 'deny'

/** Maximum characters of an argument shown before folding in the confirmation card. */
export const CONFIRM_FOLD_AT = 280

const BROWSER_REASONS = new Set(['model', 'submit', 'password_form', 'payment', 'words'])
const BROWSER_ACTIONS = new Set(['click', 'type', 'press'])

/**
 * Maps an API error from answering a confirmation to its i18n message key.
 * Accepts any error object carrying `code` (including `OpenChatError`) so the
 * helper stays pure and runnable without pulling in native runtime modules.
 */
export function confirmationErrorKey(err: unknown): 'plugins.confirm.gone' | 'plugins.confirm.failed' {
  if (typeof err === 'object' && err !== null && 'code' in err && (err as { code?: unknown }).code === 'confirmation_gone') {
    return 'plugins.confirm.gone'
  }
  return 'plugins.confirm.failed'
}

export interface FormattedArgument {
  text: string
  preview: string
  folded: boolean
  isJson: boolean
}

/** Formats one tool call argument for display, folding long values at `foldAt`. */
export function formatConfirmationArg(value: unknown, foldAt = CONFIRM_FOLD_AT): FormattedArgument {
  const isJson = typeof value !== 'string'
  let text: string
  if (typeof value === 'string') {
    text = value
  } else {
    try {
      text = JSON.stringify(value, null, 2) ?? String(value)
    } catch {
      text = String(value)
    }
  }
  const folded = text.length > foldAt
  return {
    text,
    preview: folded ? `${text.slice(0, foldAt)}…` : text,
    folded,
    isJson,
  }
}

/** Resolves a server browser confirmation reason to a valid `browser.confirm.reason.*` key. */
export function browserReasonKey(reason: string | undefined): string {
  const key = reason && BROWSER_REASONS.has(reason) ? reason : 'model'
  return `browser.confirm.reason.${key}`
}

/** Resolves a server browser action to a `browser.confirm.what.*` key, or null for unknown actions. */
export function browserActionKey(action: string | undefined): string | null {
  if (!action || !BROWSER_ACTIONS.has(action)) return null
  return `browser.confirm.what.${action}`
}
