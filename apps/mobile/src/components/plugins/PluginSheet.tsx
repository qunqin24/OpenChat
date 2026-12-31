import { isOpenChatError, type Plugin } from '@openchat/api-client'
import { router } from 'expo-router'
import { Check, ExternalLink } from 'lucide-react-native'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, AppState, Linking, Pressable, StyleSheet, Text, View } from 'react-native'

import { isHttpUrl } from '@openchat/chat-core/urls'

import { Button } from '@/components/Button'
import { PluginMark } from '@/components/plugins/PluginMark'
import { Sheet } from '@/components/Sheet'
import { TextInput } from '@/components/TextInput'
import { serverUrl } from '@/config'
import { usePersonalization } from '@/hooks/memory'
import { useConnectPlugin, useInstallPlugin, useSetPluginToken, useUninstallPlugin } from '@/hooks/plugins'
import { toast } from '@/lib/toast'
import { useColors } from '@/theme'

/**
 * One plugin (the web's PluginDialog): what it does, then installing it -
 * by signing in to the service in the browser, or with a token the person
 * pastes - and what can be done with one installed. A failure is said here: a
 * toast would be under the sheet.
 */
export function PluginSheet({ plugin, onClose }: { plugin: Plugin; onClose: () => void }) {
  const { t } = useTranslation()
  const colors = useColors()
  const install = useInstallPlugin()
  const connect = useConnectPlugin()
  const uninstall = useUninstallPlugin()
  const setToken = useSetPluginToken()
  const mode = usePersonalization().data?.pluginCalls
  const busy = install.isPending || uninstall.isPending || connect.isPending || setToken.isPending
  const oauth = plugin.authType === 'oauth'
  const tokened = plugin.authType === 'token'
  const [open, setOpen] = useState(true)
  const [replacing, setReplacing] = useState(false)
  const [token, setTyped] = useState('')
  const [error, setError] = useState<string>()
  /** Sent to the browser to sign in, and whether the person has come back since. */
  const [sent, setSent] = useState<'out' | 'back' | null>(null)
  const asking = tokened && (!plugin.installed || plugin.needsReconnect || replacing)

  // Watched for here: the page asks the list again on the same return.
  useEffect(() => {
    if (sent !== 'out') return
    const watch = AppState.addEventListener('change', (state) => {
      if (state === 'active') setSent('back')
    })
    return () => watch.remove()
  }, [sent])
  const connected = plugin.installed && !plugin.needsReconnect
  // Whether the sign-in set out to install or mend it, so that being connected says it worked.
  const [wanted, setWanted] = useState(false)
  useEffect(() => {
    if (!wanted || !connected) return
    toast.info(t('plugins.connected-toast'))
    onClose()
  }, [wanted, connected, onClose, t])

  const wording = (failure: unknown) => {
    const code = isOpenChatError(failure) ? failure.code : ''
    if (code === 'plugin_oauth_unconfigured') return t('plugins.oauth-unconfigured')
    if (code === 'plugin_unreachable') return t('plugins.unreachable', { name: plugin.name })
    if (code === 'plugin_needs_account') return t('plugins.needs-account')
    if (code === 'plugin_token_refused') return t('plugins.token-refused', { name: plugin.name })
    if (code === 'invalid_token') return t('plugins.token-invalid')
    return t('plugins.error')
  }
  const failed = { onError: (failure: unknown) => setError(wording(failure)) }

  const doConnect = () => {
    setError(undefined)
    setWanted(!connected)
    connect.mutate(plugin.id, { ...failed, onSuccess: () => setSent('out') })
  }
  const doInstall = () => {
    setError(undefined)
    install.mutate(plugin.id, {
      ...failed,
      onSuccess: () => {
        toast.info(t('plugins.installed-toast', { name: plugin.name }))
        onClose()
      },
    })
  }
  const doToken = () => {
    const value = token.trim()
    if (!value || busy) return
    setError(undefined)
    setToken.mutate(
      { id: plugin.id, token: value },
      {
        ...failed,
        onSuccess: () => {
          setTyped('')
          toast.info(t('plugins.token-saved-toast', { name: plugin.name }))
          onClose()
        },
      },
    )
  }
  const confirmUninstall = () =>
    Alert.alert(t('mobile.plugins.uninstall-title', { name: plugin.name }), t('mobile.plugins.uninstall-body'), [
      { text: t('plugins.cancel'), style: 'cancel' },
      {
        text: t('plugins.uninstall'),
        style: 'destructive',
        onPress: () => {
          setError(undefined)
          uninstall.mutate(plugin.id, {
            ...failed,
            onSuccess: () => {
              toast.info(t('plugins.uninstalled-toast', { name: plugin.name }))
              onClose()
            },
          })
        },
      },
    ])

  const link = (label: string, onPress: () => void) => (
    <Pressable style={styles.link} onPress={onPress} accessibilityRole="link">
      <Text style={[styles.linkText, { color: colors.text }]}>{label}</Text>
      <ExternalLink size={15} color={colors.text} />
    </Pressable>
  )

  return (
    <Sheet
      open={open}
      onClose={() => {
        setOpen(false)
        // The sheet goes down before it leaves the tree.
        setTimeout(onClose, 400)
      }}
    >
      <View style={styles.body}>
        <View style={styles.head}>
          <PluginMark plugin={plugin} size={52} />
          <Text style={[styles.title, { color: colors.text }]} accessibilityRole="header">
            {plugin.installed ? plugin.name : t('plugins.install-title', { name: plugin.name })}
          </Text>
          <Text style={[styles.about, { color: colors.text2 }]}>{plugin.about || plugin.description}</Text>
        </View>
        {plugin.needsReconnect ? (
          <Text style={[styles.note, { color: colors.warning }]}>
            {t(tokened ? 'plugins.needs-new-token' : 'plugins.needs-reconnect', { name: plugin.name })}
          </Text>
        ) : null}
        {plugin.writeTools > 0 ? (
          <Text style={[styles.note, { color: colors.text2 }]}>
            {t('mobile.plugins.tool-counts', { read: plugin.readTools, write: plugin.writeTools })}
          </Text>
        ) : plugin.readTools > 0 ? (
          <View style={styles.point}>
            <Check size={16} color={colors.text2} />
            <Text style={[styles.note, { color: colors.text2 }]}>{t('plugins.point-read', { count: plugin.readTools })}</Text>
          </View>
        ) : null}
        {plugin.installed && plugin.writeTools > 0 && mode ? (
          <Pressable
            style={[styles.setting, { backgroundColor: colors.well }]}
            accessibilityRole="button"
            onPress={() => {
              onClose()
              router.push('/settings/permissions')
            }}
          >
            <Text style={[styles.settingLabel, { color: colors.text }]}>{t('settings.permissions.plugin-calls')}</Text>
            <Text style={[styles.note, { color: colors.text2 }]}>{t(`settings.permissions.${mode}`)}</Text>
          </Pressable>
        ) : null}

        {asking ? (
          <View style={styles.token}>
            <Text style={[styles.label, { color: colors.text }]}>{t('plugins.token-label', { name: plugin.name })}</Text>
            <TextInput
              style={[styles.input, { color: colors.text, backgroundColor: colors.field }]}
              value={token}
              onChangeText={(value) => {
                setTyped(value)
                setError(undefined)
              }}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="off"
              importantForAutofill="no"
              placeholder={t('plugins.token-placeholder')}
              placeholderTextColor={colors.text3}
              accessibilityLabel={t('plugins.token-label', { name: plugin.name })}
              returnKeyType="done"
              onSubmitEditing={doToken}
            />
            {/* The address is an administrator's: only an https page is offered. */}
            {isHttpUrl(plugin.tokenUrl) && plugin.tokenUrl.startsWith('https:')
              ? link(t('plugins.token-get'), () => void Linking.openURL(plugin.tokenUrl).catch(() => setError(t('plugins.error'))))
              : null}
          </View>
        ) : null}

        {oauth && !connected ? (
          <View>
            <Text style={[styles.note, { color: colors.text2 }]}>{t('mobile.plugins.browser-note')}</Text>
            {link(t('mobile.plugins.open-web'), () => void Linking.openURL(serverUrl).catch(() => setError(t('plugins.error'))))}
          </View>
        ) : null}
        {sent === 'back' && wanted && !connected ? <Text style={[styles.note, { color: colors.warning }]}>{t('mobile.plugins.not-connected')}</Text> : null}
        {error ? (
          <Text style={[styles.note, { color: colors.errInk }]} accessibilityLiveRegion="polite">
            {error}
          </Text>
        ) : null}

        <View style={styles.actions}>
          {asking ? (
            <Button label={t('plugins.token-connect')} onPress={doToken} busy={setToken.isPending} disabled={busy || !token.trim()} />
          ) : !plugin.installed ? (
            <Button
              label={oauth ? t('plugins.authorize', { name: plugin.name }) : t('plugins.install')}
              onPress={oauth ? doConnect : doInstall}
              busy={install.isPending || connect.isPending}
              disabled={busy}
            />
          ) : oauth ? (
            <Button kind={plugin.needsReconnect ? 'primary' : 'secondary'} label={t('plugins.reconnect')} onPress={doConnect} busy={connect.isPending} disabled={busy} />
          ) : tokened ? (
            <Button kind="secondary" label={t('plugins.token-replace')} onPress={() => setReplacing(true)} disabled={busy} />
          ) : null}
          {replacing && asking && !plugin.needsReconnect ? (
            <Button
              kind="secondary"
              label={t('plugins.cancel')}
              onPress={() => {
                setReplacing(false)
                setTyped('')
                setError(undefined)
              }}
            />
          ) : null}
          {plugin.installed ? (
            <Pressable style={styles.uninstall} disabled={busy} onPress={confirmUninstall} accessibilityRole="button">
              <Text style={[styles.linkText, { color: colors.errInk }]}>{t('plugins.uninstall')}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </Sheet>
  )
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 8, paddingBottom: 4, gap: 12 },
  head: { alignItems: 'center', gap: 8 },
  title: { fontSize: 19, lineHeight: 27, fontWeight: '600', textAlign: 'center' },
  about: { fontSize: 14, lineHeight: 21, textAlign: 'center' },
  note: { flexShrink: 1, fontSize: 13, lineHeight: 19 },
  point: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  setting: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, paddingHorizontal: 14, borderRadius: 16 },
  settingLabel: { flex: 1, fontSize: 15 },
  token: { gap: 8 },
  label: { fontSize: 14, fontWeight: '500' },
  input: { height: 46, borderRadius: 23, paddingHorizontal: 16, fontSize: 16 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, alignSelf: 'flex-start' },
  linkText: { fontSize: 14, fontWeight: '500' },
  actions: { gap: 8 },
  uninstall: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
})
