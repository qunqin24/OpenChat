import type { components } from '@openchat/api-client'
import { Check } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, StyleSheet, View } from 'react-native'

import { Button } from '@/components/Button'
import { Group, Help, Row, SettingsPage } from '@/components/settings/parts'
import { usePersonalization, useUpdatePersonalization } from '@/hooks/memory'
import { toast } from '@/lib/toast'
import { useColors } from '@/theme'

type Mode = components['schemas']['PluginCallsMode']

const MODES: Mode[] = ['ask', 'allow']

/** What the person allows without being asked (the web's PermissionsTab), saved as it is picked. */
export default function PermissionsScreen() {
  const { t } = useTranslation()
  const colors = useColors()
  const personalization = usePersonalization()
  const update = useUpdatePersonalization()
  const mode = personalization.data?.pluginCalls ?? 'ask'

  const pick = (next: Mode) => {
    if (next !== mode) update.mutate({ pluginCalls: next }, { onError: () => toast.error(t('settings.personalization.save-failed')) })
  }

  return (
    <SettingsPage title={t('settings.tabs.permissions')}>
      {personalization.isPending ? (
        <ActivityIndicator color={colors.text3} />
      ) : !personalization.data ? (
        <View style={styles.failed}>
          <Help tone="error">{t('settings.load-failed')}</Help>
          <Button kind="secondary" label={t('settings.retry')} onPress={() => void personalization.refetch()} />
        </View>
      ) : (
        <Group
          title={`${t('settings.permissions.plugins')} · ${t('settings.permissions.plugin-calls')}`}
          note={mode === 'allow' ? t('settings.permissions.allow-note') : undefined}
        >
          {MODES.map((value) => (
            <Row
              key={value}
              label={t(`settings.permissions.${value}`)}
              chevron={false}
              disabled={update.isPending}
              right={mode === value ? <Check size={18} color={colors.text} /> : null}
              onPress={() => pick(value)}
            />
          ))}
        </Group>
      )}
    </SettingsPage>
  )
}

const styles = StyleSheet.create({
  failed: { gap: 10 },
})
