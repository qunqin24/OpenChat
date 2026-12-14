import { Link } from '@tanstack/react-router'
import { ArrowRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/shadcn/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/shadcn/ui/tabs'
import { cn } from '@/lib/utils'

type SearchModeProps = {
  native: boolean
  blocked: boolean
  pending: boolean
  onChange: (native: boolean) => void
  children: ReactNode
}

// The tabs share one moving background so it can slide between the two labels.
const triggerStyle =
  'relative max-sm:px-1 data-[state=active]:bg-transparent data-[state=active]:shadow-none dark:data-[state=active]:border-transparent dark:data-[state=active]:bg-transparent'

export function SearchMode({ native, blocked, pending, onChange, children }: SearchModeProps) {
  const { t } = useTranslation()
  return (
    <Tabs
      value={native ? 'native' : 'third-party'}
      onValueChange={(mode) => {
        if (!pending && !blocked) onChange(mode === 'native')
      }}
      className="w-full gap-6"
    >
      <TabsList
        aria-label={t('admin.web-search.provider')}
        aria-describedby={blocked ? 'web-search-mode-blocked' : undefined}
        aria-busy={pending}
        className="relative grid w-full touch-pan-y grid-cols-2 select-none"
        onMouseDownCapture={(event) => {
          // Radix selects on both mousedown and focus. Use just focus so a
          // single click can't submit twice before the mutation renders.
          const tab = event.target
          if (event.button !== 0 || event.ctrlKey || !(tab instanceof HTMLButtonElement)) return
          if (tab === document.activeElement) return
          event.preventDefault()
          tab.focus()
        }}
        onPointerDown={(event) => {
          // Only a gesture starting on the selected tab can drag the thumb.
          const tab = event.target
          if (!event.isPrimary || event.button !== 0 || !(tab instanceof HTMLButtonElement)) return
          if (tab.getAttribute('aria-selected') === 'true') {
            event.currentTarget.setPointerCapture(event.pointerId)
          }
        }}
        onPointerUp={(event) => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
          const tab = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLButtonElement>('[role="tab"]')
          if (tab && event.currentTarget.contains(tab)) tab.focus()
        }}
      >
        <span aria-hidden="true" className="pointer-events-none absolute inset-0.75">
          <span
            className={cn(
              'bg-background dark:border-input dark:bg-input/30 block h-full w-1/2 rounded-md border border-transparent shadow-sm',
              'motion-safe:transition-transform motion-safe:duration-150',
              native && 'translate-x-full rtl:-translate-x-full',
            )}
          />
        </span>
        <TabsTrigger value="third-party" className={triggerStyle}>
          {t('admin.web-search.third-party')}
        </TabsTrigger>
        <TabsTrigger value="native" className={triggerStyle} disabled={blocked}>
          {t('admin.web-search.native')}
        </TabsTrigger>
      </TabsList>
      {/* Keep unsaved settings when switching back. */}
      <TabsContent value="third-party" forceMount hidden={native} className="space-y-10">
        {blocked && (
          <p id="web-search-mode-blocked" className="text-muted-foreground text-sm">
            {t('admin.web-search.native-blocked')}
          </p>
        )}
        {children}
      </TabsContent>
      <TabsContent value="native">
        <div className="flex flex-col items-start gap-4 rounded-lg border p-4 sm:flex-row sm:items-center">
          <div className="flex-1 space-y-1">
            <p className="text-sm font-medium">{t('admin.web-search.native-title')}</p>
            <p className="text-muted-foreground text-sm">{t('admin.web-search.native-hint')}</p>
          </div>
          <Button asChild variant="outline" size="sm">
            <Link to="/admin/models">
              {t('admin.web-search.view-models')}
              <ArrowRight aria-hidden="true" className="rtl:rotate-180" />
            </Link>
          </Button>
        </div>
      </TabsContent>
    </Tabs>
  )
}
