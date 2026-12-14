import type { BrowserProgress } from '@openchat/api-client'
import { targetName } from '@openchat/chat-core/browser-tool'
import { AppWindow } from 'lucide-react-native'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'

import { useAnswerPluginConfirmation } from '@/hooks/confirmations'
import { browserActionKey, browserReasonKey, confirmationErrorKey, type ConfirmationDecision } from '@/lib/confirmations'
import { useColors } from '@/theme'

interface BrowserConfirmCardProps {
  conversationId: string
  progress: BrowserProgress
}

/**
 * A browser action waiting for the user's decision inside an active reply
 * (mirrors the web's BrowserConfirmCard): displays the site, reason, action,
 * target URL, and 拒绝 / 这个网站本对话都允许 / 允许 actions.
 */
export function BrowserConfirmCard({ conversationId, progress }: BrowserConfirmCardProps) {
  const { t } = useTranslation()
  const colors = useColors()
  const answer = useAnswerPluginConfirmation(conversationId)
  const [error, setError] = useState('')
  const site = progress.site ?? ''
  const target = targetName(progress.target)
  const actionKey = browserActionKey(progress.action)

  const decide = (decision: ConfirmationDecision) => {
    if (!progress.confirmationId) return
    setError('')
    answer.mutate(
      { confirmationId: progress.confirmationId, decision },
      { onError: (err) => setError(t(confirmationErrorKey(err))) },
    )
  }

  return (
    <View
      style={[styles.card, { backgroundColor: colors.card, borderColor: colors.line }]}
      accessibilityLabel={t('browser.confirm.label')}
    >
      <View style={styles.head}>
        <View style={[styles.iconBox, { backgroundColor: colors.panel }]}>
          <AppWindow size={16} color={colors.text2} />
        </View>
        <View style={styles.headText}>
          <Text style={[styles.title, { color: colors.text }]}>{t('browser.confirm.title', { site })}</Text>
          <Text style={[styles.hint, { color: colors.text3 }]}>
            {t(browserReasonKey(progress.reason) as 'browser.confirm.reason.model')}
          </Text>
        </View>
      </View>

      <View style={[styles.details, { backgroundColor: colors.code }]}>
        <View style={styles.row}>
          <Text style={[styles.label, { color: colors.text3 }]}>{t('browser.confirm.action')}</Text>
          <Text style={[styles.value, { color: colors.text }]}>
            {actionKey
              ? t(actionKey as 'browser.confirm.what.click', { target: target || t('browser.confirm.unnamed') })
              : progress.action}
          </Text>
        </View>
        {progress.url ? (
          <View style={styles.row}>
            <Text style={[styles.label, { color: colors.text3 }]}>{t('browser.confirm.page')}</Text>
            <Text style={[styles.value, { color: colors.text2 }]} numberOfLines={2} selectable>
              {progress.url}
            </Text>
          </View>
        ) : null}
      </View>

      {error ? (
        <Text style={[styles.error, { color: colors.errInk }]} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}

      <View style={styles.actions}>
        <ActionPill label={t('plugins.confirm.deny')} disabled={answer.isPending} onPress={() => decide('deny')} style={styles.deny} />
        <ActionPill label={t('browser.confirm.always')} disabled={answer.isPending} onPress={() => decide('always')} />
        <ActionPill label={t('plugins.confirm.allow')} primary busy={answer.isPending} disabled={answer.isPending} onPress={() => decide('allow')} />
      </View>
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

const styles = StyleSheet.create({
  card: { borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, padding: 14, gap: 10 },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  iconBox: { width: 30, height: 30, borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  headText: { flex: 1, gap: 2 },
  title: { fontSize: 15, lineHeight: 21, fontWeight: '600' },
  hint: { fontSize: 13, lineHeight: 18 },
  details: { borderRadius: 12, padding: 10, gap: 8 },
  row: { gap: 2 },
  label: { fontSize: 12, lineHeight: 16, fontWeight: '500' },
  value: { fontSize: 13, lineHeight: 19 },
  error: { fontSize: 13, lineHeight: 18 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: 8, marginTop: 2 },
  deny: { marginRight: 'auto' },
  pill: { minHeight: 36, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 7, flexDirection: 'row', alignItems: 'center', gap: 6 },
  pillLabel: { fontSize: 13, lineHeight: 18, fontWeight: '500' },
  dimmed: { opacity: 0.65 },
  pressed: { transform: [{ scale: 0.98 }] },
})
