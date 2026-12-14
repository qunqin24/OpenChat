import { useQuery } from '@tanstack/react-query'
import { ChevronsUpDown, Loader2, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/shadcn/ui/button'
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/shadcn/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/shadcn/ui/popover'
import { adminKeys } from '@/features/admin/use-admin'
import { searchIcons, type BrandIcon } from './brand-icons'

export type { BrandIcon } from './brand-icons'

/**
 * A brand icon from Simple Icons (simpleicons.org, CC0), searched by name. The
 * pick hands back the icon's path and colour, which the plugin keeps, so the
 * pages that draw it need nothing of the set.
 */
export function IconPicker({ slug, onPick }: { slug: string; onPick: (icon: BrandIcon | null) => void }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const { data: matches, isError } = useQuery({
    queryKey: adminKeys.brandIcons(q),
    queryFn: async () => searchIcons(await import('virtual:brand-icons'), q),
    enabled: open,
    staleTime: Infinity,
    networkMode: 'always',
  })

  return (
    <div className="flex gap-2">
      {/* Modal: the picker sits in the plugin's Sheet, whose scroll lock
          swallows the wheel over anything outside it, the list portalled to
          <body> included; a modal popover is a scroll layer of its own. */}
      <Popover open={open} onOpenChange={setOpen} modal>
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" className="flex-1 justify-between font-normal">
            <span className={slug ? '' : 'text-muted-foreground'}>{slug || t('admin.plugins.icon-none')}</span>
            <ChevronsUpDown className="opacity-50" aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-80 p-0" align="start">
          <Command shouldFilter={false}>
            <CommandInput placeholder={t('admin.plugins.icon-search')} value={query} onValueChange={setQuery} />
            <CommandList>
              {isError ? (
                <p className="text-muted-foreground py-6 text-center text-sm">{t('state.error')}</p>
              ) : !matches ? (
                <div className="text-muted-foreground flex items-center justify-center gap-2 py-6 text-sm">
                  <Loader2 data-motion="essential" className="size-4 animate-spin" aria-hidden="true" />
                  {t('admin.plugins.icon-loading')}
                </div>
              ) : (
                <>
                  <CommandEmpty>{t('admin.plugins.icon-empty')}</CommandEmpty>
                  {matches.map((icon) => (
                    <CommandItem
                      key={icon.slug}
                      value={icon.slug}
                      onSelect={() => {
                        onPick(icon)
                        setOpen(false)
                      }}
                    >
                      <svg viewBox="0 0 24 24" className="size-4 shrink-0" fill={`#${icon.hex}`} aria-hidden="true">
                        <path d={icon.path} />
                      </svg>
                      <span className="truncate">{icon.title}</span>
                      <span className="text-muted-foreground ms-auto text-xs">{icon.slug}</span>
                    </CommandItem>
                  ))}
                </>
              )}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {slug && (
        <Button type="button" variant="ghost" size="icon" aria-label={t('admin.plugins.icon-clear')} onClick={() => onPick(null)}>
          <X />
        </Button>
      )}
    </div>
  )
}
