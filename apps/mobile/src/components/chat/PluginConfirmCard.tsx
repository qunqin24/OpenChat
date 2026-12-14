import type { PluginBadge, PluginCallProgress } from '@openchat/api-client'
import { Plug } from 'lucide-react-native'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native'

import { useAnswerPluginConfirmation } from '@/hooks/confirmations'
import { confirmationErrorKey, formatConfirmationArg, type ConfirmationDecision } from '@/lib/confirmations'
import { useColors } from '@/theme'

interface PluginConfirmCardProps {
  conversationId: string
  call: PluginCallProgress
  plugin?: PluginBadge
}

/**
 * A plugin call waiting for the user's decision inside an active reply (mirrors
 * the web's PluginConfirmCard): displays the plugin, tool, arguments, and
 * 拒绝 / 本对话都允许 / 允许 actions.
 */
export function PluginConfirmCard({ conversationId, call, plugin }: PluginConfirmCardProps) {
  const { t } = useTranslation()
  const colors = useColors()
  const answer = useAnswerPluginConfirmation(conversationId)
  const [error, setError] = useState('')
  const name = plugin?.name ?? call.plugin
  const entries = Object.entries(call.arguments ?? {})

  const decide = (decision: ConfirmationDecision) => {
    if (!call.confirmationId) return
    setError('')
    answer.mutate(
      { confirmationId: call.confirmationId, decision },
      { onError: (err) => setError(t(confirmationErrorKey(err))) },
    )
  }

  return (
    <View
      style={[styles.card, { backgroundColor: colors.card, borderColor: colors.line }]}
      accessibilityLabel={t('plugins.confirm.label')}
    >
      <View style={styles.head}>
        <View style={[styles.iconBox, { backgroundColor: colors.panel }]}>
          <Plug size={16} color={colors.text2} />
        </View>
        <View style={styles.headText}>
          <Text style={[styles.title, { color: colors.text }]}>{t('plugins.confirm.title', { plugin: name, tool: call.tool })}</Text>
          <Text style={[styles.hint, { color: colors.text3 }]}>{t('plugins.confirm.hint', { plugin: name })}</Text>
        </View>
      </View>

      {entries.length === 0 ? (
        <Text style={[styles.empty, { color: colors.text3 }]}>{t('plugins.confirm.no-arguments')}</Text>
      ) : (
        <View style={[styles.args, { backgroundColor: colors.code }]}>
          {entries.map(([key, value]) => (
            <ArgumentRow key={key} name={key} value={value} />
          ))}
        </View>
      )}

      {error ? (
        <Text style={[styles.error, { color: colors.errInk }]} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}

      <View style={styles.actions}>
        <ActionPill label={t('plugins.confirm.deny')} disabled={answer.isPending} onPress={() => decide('deny')} style={styles.deny} />
        <ActionPill label={t('plugins.confirm.always')} disabled={answer.isPending} onPress={() => decide('always')} />
        <ActionPill label={t('plugins.confirm.allow')} primary busy={answer.isPending} disabled={answer.isPending} onPress={() => decide('allow')} />
      </View>
    </View>
  )
}

function ArgumentRow({ name, value }: { name: string; value: unknown }) {
  const { t } = useTranslation()
  const colors = useColors()
  const [open, setOpen] = useState(false)
  const formatted = formatConfirmationArg(value)

  return (
    <View style={styles.argRow}>
      <Text style={[styles.argName, { color: colors.text3 }]}>{name}</Text>
      <Text style={[styles.argValue, formatted.isJson && styles.mono, { color: colors.text }]} selectable>
        {formatted.folded && !open ? formatted.preview : formatted.text}
      </Text>
      {formatted.folded ? (
        <Pressable hitSlop={6} onPress={() => setOpen((v) => !v)} accessibilityRole="button">
          <Text style={[styles.more, { color: colors.text2 }]}>{open ? t('plugins.confirm.less') : t('plugins.confirm.more')}</Text>
        </Pressable>
      ) : null}
    </View>
  )
}

function ActionPill({
  label,
  primary = false,
  busy = false,
  disabled = false,
  onPress,
  style,
}: {
  label: string
  primary?: boolean
  busy?: boolean
  disabled?: boolean
  onPress: () => void
  style?: object
}) {
  const colors = useColors()
  const ink = primary ? colors.accentFg : colors.text
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled, busy }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.pill,
        { backgroundColor: primary ? colors.accent : colors.field },
        disabled && styles.dimmed,
        pressed && styles.pressed,
        style,
      ]}
    >
      {busy ? <ActivityIndicator size="small" color={ink} /> : null}
      <Text style={[styles.pillLabel, { color: ink }]}>{label}</Text>
    </Pressable>
  )
}

const monoFont = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' })

const styles = StyleSheet.create({
  card: { borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, padding: 14, gap: 10 },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  iconBox: { width: 30, height: 30, borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  headText: { flex: 1, gap: 2 },
  title: { fontSize: 15, lineHeight: 21, fontWeight: '600' },
  hint: { fontSize: 13, lineHeight: 18 },
  empty: { fontSize: 13, lineHeight: 18 },
  args: { borderRadius: 12, padding: 10, gap: 8 },
  argRow: { gap: 2 },
  argName: { fontSize: 12, lineHeight: 16, fontWeight: '500' },
  argValue: { fontSize: 13, lineHeight: 19 },
  mono: { fontFamily: monoFont, fontSize: 12, lineHeight: 17 },
  more: { fontSize: 12, lineHeight: 18, fontWeight: '500', marginTop: 2 },
  error: { fontSize: 13, lineHeight: 18 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: 8, marginTop: 2 },
  deny: { marginRight: 'auto' },
  pill: { minHeight: 36, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 7, flexDirection: 'row', alignItems: 'center', gap: 6 },
  pillLabel: { fontSize: 13, lineHeight: 18, fontWeight: '500' },
  dimmed: { opacity: 0.65 },
  pressed: { transform: [{ scale: 0.98 }] },
})
