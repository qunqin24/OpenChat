import type { Plugin } from '@openchat/api-client'
import { Check, ChevronRight, Puzzle } from 'lucide-react-native'
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Button } from '@/components/Button'
import { Chips } from '@/components/Chips'
import { HEADER, PageHeader, PageTitle, useTitlePassed } from '@/components/Header'
import { PluginMark } from '@/components/plugins/PluginMark'
import { PluginSheet } from '@/components/plugins/PluginSheet'
import { EmptyState } from '@/components/settings/parts'
import { usePlugins } from '@/hooks/plugins'
import { useColors } from '@/theme'

/**
 * Plugins (the web's PluginsPage): what an administrator added, for each
 * person to install. The featured one on top, the rest under the filters -
 * all, installed, and the categories in use - and each opens its own sheet.
 */
export default function PluginsScreen() {
  const { t } = useTranslation()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { passed, onScroll } = useTitlePassed()
  const plugins = usePlugins()
  // `all`, `installed`, or a category under a prefix no category can be taken for.
  const [filter, setFilter] = useState<string>('all')
  const [open, setOpen] = useState<string | null>(null)
  const [pulled, setPulled] = useState(false)
  const close = useCallback(() => setOpen(null), [])

  const items = plugins.data?.items ?? []
  const featured = items.find((p) => p.featured && !p.installed) ?? items.find((p) => p.featured)
  const categories = [...new Set(items.map((p) => p.category).filter(Boolean))]
  const shown = items.filter((p) =>
    filter === 'installed' ? p.installed : filter.startsWith('in:') ? p.category === filter.slice(3) : p !== featured,
  )
  const chosen = items.find((p) => p.id === open)

  return (
    <View style={[styles.page, { backgroundColor: colors.bg }]}>
      <ScrollView
        onScroll={onScroll}
        scrollEventThrottle={32}
        contentContainerStyle={{ paddingTop: insets.top + HEADER + 14, paddingBottom: insets.bottom + 24 }}
        refreshControl={
          <RefreshControl
            refreshing={pulled}
            progressViewOffset={insets.top + HEADER}
            tintColor={colors.text3}
            colors={[colors.text]}
            progressBackgroundColor={colors.card}
            onRefresh={() => {
              setPulled(true)
              void plugins.refetch().finally(() => setPulled(false))
            }}
          />
        }
      >
        <View style={styles.head}>
          <PageTitle>{t('plugins.title')}</PageTitle>
          <Text style={[styles.sub, { color: colors.text2 }]}>{t('plugins.subtitle')}</Text>
        </View>
        {plugins.isPending ? (
          <ActivityIndicator color={colors.text3} style={styles.spinner} accessibilityLabel={t('state.loading')} />
        ) : !plugins.data ? (
          <View style={styles.pad}>
            <Button kind="secondary" label={t('plugins.retry')} onPress={() => void plugins.refetch()} />
          </View>
        ) : items.length === 0 ? (
          <EmptyState icon={<Puzzle size={26} color={colors.text2} />} text={`${t('plugins.empty')}\n${t('plugins.empty-hint')}`} />
        ) : (
          <>
            {featured && filter === 'all' ? (
              <Pressable
                onPress={() => setOpen(featured.id)}
                accessibilityRole="button"
                style={({ pressed }) => [styles.hero, { backgroundColor: colors.bubble }, pressed && styles.pressed]}
              >
                <PluginMark plugin={featured} size={52} />
                <Text style={[styles.label, { color: colors.text3 }]}>{t('plugins.featured')}</Text>
                <Text style={[styles.heroName, { color: colors.text }]}>{featured.name}</Text>
                <Text style={[styles.desc, { color: colors.text2 }]}>{featured.about || featured.description}</Text>
                {featured.installed ? <Installed plugin={featured} /> : null}
              </Pressable>
            ) : null}
            <View style={styles.pad}>
              <Chips
                label={t('plugins.filters')}
                value={filter}
                onChange={setFilter}
                items={[
                  { key: 'all', label: t('plugins.all') },
                  { key: 'installed', label: t('plugins.installed-count', { count: items.filter((p) => p.installed).length }) },
                  ...categories.map((name) => ({ key: `in:${name}`, label: name })),
                ]}
              />
            </View>
            {shown.length === 0 ? (
              <Text style={[styles.none, { color: colors.text2 }]}>{t(filter === 'installed' ? 'plugins.none-installed' : 'plugins.none-here')}</Text>
            ) : (
              shown.map((plugin) => (
                <Pressable
                  key={plugin.id}
                  onPress={() => setOpen(plugin.id)}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.press }]}
                >
                  <PluginMark plugin={plugin} size={40} />
                  <View style={styles.rowText}>
                    <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>
                      {plugin.name}
                    </Text>
                    <Text style={[styles.desc, { color: colors.text2 }]} numberOfLines={2}>
                      {plugin.description}
                    </Text>
                    {plugin.installed ? <Installed plugin={plugin} /> : null}
                  </View>
                  <ChevronRight size={18} color={colors.text3} />
                </Pressable>
              ))
            )}
          </>
        )}
      </ScrollView>
      <PageHeader title={t('plugins.title')} passed={passed} />
      {chosen ? <PluginSheet key={chosen.id} plugin={chosen} onClose={close} /> : null}
    </View>
  )
}

/** That a plugin is installed, or that its account needs connecting again. */
function Installed({ plugin }: { plugin: Plugin }) {
  const { t } = useTranslation()
  const colors = useColors()
  if (plugin.needsReconnect) return <Text style={[styles.label, { color: colors.warning }]}>{t('plugins.reconnect')}</Text>
  return (
    <View style={styles.badge}>
      <Check size={13} color={colors.text3} />
      <Text style={[styles.label, { color: colors.text3 }]}>{t('plugins.installed')}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  head: { paddingHorizontal: 20, gap: 4, paddingBottom: 16 },
  sub: { fontSize: 14, lineHeight: 21 },
  spinner: { marginTop: 32 },
  pad: { paddingHorizontal: 20, paddingBottom: 8 },
  hero: { marginHorizontal: 20, marginBottom: 16, padding: 16, borderRadius: 20, gap: 4 },
  pressed: { opacity: 0.7 },
  heroName: { fontSize: 18, lineHeight: 25, fontWeight: '600' },
  label: { fontSize: 12, lineHeight: 18, fontWeight: '500' },
  desc: { fontSize: 13, lineHeight: 19 },
  none: { fontSize: 14, textAlign: 'center', marginTop: 24, paddingHorizontal: 20 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 68, paddingHorizontal: 20, paddingVertical: 10 },
  rowText: { flex: 1, gap: 2 },
  name: { fontSize: 16, lineHeight: 23 },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 4 },
})
