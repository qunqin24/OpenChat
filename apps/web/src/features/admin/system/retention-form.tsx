import { zodResolver } from '@hookform/resolvers/zod'
import type { SystemSettings } from '@openchat/api-client'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { z } from 'zod'

import { ConfirmDialog } from '@/components/shadcn/confirm-dialog'
import { Button } from '@/components/shadcn/ui/button'
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/shadcn/ui/form'
import { Input } from '@/components/shadcn/ui/input'
import { adminKeys } from '@/features/admin/use-admin'
import { api, unwrap } from '@/lib/api'
import { retentionChange } from '@/lib/retention'

/**
 * How long the server's cleanup keeps what it removes: conversations people
 * deleted, uploads never sent, orphaned files and audit logs. The
 * ranges match the server's (internal/api/retention.go), which checks them too.
 */
export function RetentionForm({ settings }: { settings: SystemSettings }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  const whole = (min: number, max: number) =>
    z.coerce
      .number({ error: t('admin.settings.system.retention.whole') })
      .int(t('admin.settings.system.retention.whole'))
      .min(min, t('admin.settings.system.retention.range', { min, max }))
      .max(max, t('admin.settings.system.retention.range', { min, max }))
  const schema = z.object({
    deletedRetentionDays: whole(1, 3650),
    unsentUploadHours: whole(1, 8760),
    orphanFileHours: whole(1, 8760),
    auditLogRetentionDays: whole(0, 3650),
  })
  type Values = z.infer<typeof schema>
  const [pending, setPending] = useState<Partial<Values> | null>(null)

  const form = useForm<z.input<typeof schema>, unknown, Values>({
    resolver: zodResolver(schema),
    values: {
      deletedRetentionDays: settings.deletedRetentionDays,
      unsentUploadHours: settings.unsentUploadHours,
      orphanFileHours: settings.orphanFileHours,
      auditLogRetentionDays: settings.auditLogRetentionDays,
    },
  })

  const save = useMutation({
    mutationFn: async (body: Partial<Values>) => unwrap(await api.PATCH('/admin/system', { body })),
    onSuccess: (next) => {
      queryClient.setQueryData(adminKeys.system(), next)
      toast.success(t('admin.settings.system.retention.saved'))
    },
    onError: () => toast.error(t('admin.settings.system.save-failed')),
  })

  const submit = (values: Values) => {
    const { patch, confirm } = retentionChange(settings, values)
    if (confirm) setPending(patch)
    else save.mutate(patch)
  }

  const fields = [
    { name: 'deletedRetentionDays', unit: 'days', label: 'deleted', hint: 'deleted-hint' },
    { name: 'unsentUploadHours', unit: 'hours', label: 'unsent', hint: 'unsent-hint' },
    { name: 'orphanFileHours', unit: 'hours', label: 'orphan', hint: 'orphan-hint' },
    { name: 'auditLogRetentionDays', unit: 'days', label: 'audit', hint: 'audit-hint' },
  ] as const

  return (
    <div className="space-y-4 py-4">
      <div className="space-y-1">
        <div className="text-sm font-medium">{t('admin.settings.system.retention.title')}</div>
        <p className="text-muted-foreground text-sm">{t('admin.settings.system.retention.hint')}</p>
      </div>
      <Form {...form}>
        <form className="space-y-4" onSubmit={form.handleSubmit(submit)}>
          {fields.map((item) => (
            <FormField
              key={item.name}
              control={form.control}
              name={item.name}
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t(`admin.settings.system.retention.${item.label}`)}</FormLabel>
                  <div className="flex items-center gap-2">
                    <FormControl>
                      <Input
                        type="number"
                        required
                        inputMode="numeric"
                        className="w-28"
                        {...field}
                        value={field.value as number | string}
                      />
                    </FormControl>
                    <span className="text-muted-foreground text-sm">{t(`admin.settings.system.retention.${item.unit}`)}</span>
                  </div>
                  <FormDescription>{t(`admin.settings.system.retention.${item.hint}`)}</FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
          ))}
          <Button type="submit" disabled={save.isPending || !form.formState.isDirty}>
            {t('admin.settings.system.retention.save')}
          </Button>
        </form>
      </Form>
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => { if (!open) setPending(null) }}
        destructive
        title={t('admin.settings.system.retention.audit-confirm')}
        desc={t('admin.settings.system.retention.audit-warning', { days: pending?.auditLogRetentionDays })}
        confirmText={t('admin.settings.system.retention.save')}
        handleConfirm={() => {
          if (pending) save.mutate(pending)
          setPending(null)
        }}
      />
    </div>
  )
}
