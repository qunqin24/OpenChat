import type { TFunction } from 'i18next'

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/shadcn/ui/tooltip'
import { cn } from '@/lib/utils'
import { knownErrorCode, toneClass } from '../format'
import type { UsageLog } from '../use-usage-logs'

export function Pill({
  tone,
  label,
  children,
}: {
  tone: 'fast' | 'medium' | 'slow'
  label: string
  children: React.ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className={cn(
            'rounded-md px-1.5 py-0.5 font-mono text-xs whitespace-nowrap tabular-nums',
            toneClass[tone],
          )}
        >
          {children}
        </span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

/**
 * A failed request has no tokens or cost to show. In their place: what went
 * wrong, in a word, with the chat's own sentence for the code and the
 * provider's (scrubbed) message in the tooltip.
 */
export function ErrorCell({ log, t }: { log: UsageLog; t: TFunction<'common'> }) {
  const known = knownErrorCode(log.errorCode)
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="text-destructive block max-w-56 truncate text-sm font-medium" tabIndex={0}>
          {known ? t(`admin.usage.error-code.${known}`) : (log.errorCode ?? t('admin.usage.status-error'))}
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-sm">
        <div className="flex flex-col gap-1">
          {known && <span>{t(`chat.error.${known}`)}</span>}
          {log.errorMessage && <span className="font-mono opacity-80">{log.errorMessage}</span>}
          {log.errorCode && <span className="font-mono opacity-60">{log.errorCode}</span>}
        </div>
      </TooltipContent>
    </Tooltip>
  )
}
