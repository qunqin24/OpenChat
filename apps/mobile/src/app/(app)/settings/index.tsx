import { router } from 'expo-router'
import { BookOpen, Brain, ChevronRight, Database, Info, Languages, LogOut, NotebookPen, ShieldCheck, SunMoon } from 'lucide-react-native'
import { useState, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native'

import { SearchField } from '@/components/SearchField'
import { Group, Help, Row, SettingsPage } from '@/components/settings/parts'
import { Sheet, SheetOption } from '@/components/Sheet'
import { UserAvatar } from '@/components/UserAvatar'
import { useMemories, usePersonalization } from '@/hooks/memory'
import { languages, themes, useAppearance, type LanguageChoice, type Theme } from '@/lib/appearance'
import { matchesSetting } from '@/lib/settings-search'
import { signOut, useUser } from '@/lib/session'
import { useColors } from '@/theme'

const LANGUAGE_NAMES = { zh: '中文', en: 'English' }

/**
 * Settings (the web's SettingsDialog), as a list of pages: the account at the
 * top, then how the app looks, what the model knows of the person, what it may
 * do, their data, and the app itself. A search narrows the rows by their names
 * and the web's keywords. Theme and language apply as soon as they are
 * picked, as on the web.
 */
export default function SettingsScreen() {
  const { t } = useTranslation()
  const colors = useColors()
  const user = useUser()
  const { theme, language, setTheme, setLanguage } = useAppearance()
  const personalization = usePersonalization()
  const memories = useMemories()
  const [picking, setPicking] = useState<'theme' | 'language' | null>(null)
  const [query, setQuery] = useState('')
  if (!user) return null

  const themeName = (value: Theme) => t(`chat.theme.${value}`)
  const languageName = (value: LanguageChoice) => (value === 'system' ? t('chat.theme.system') : LANGUAGE_NAMES[value])
  const icon = (Icon: typeof Brain) => <Icon size={22} color={colors.text} />
  const memoryCount =
    memories.data && personalization.data ? t('settings.memory.count', { n: memories.data.length, max: personalization.data.memoryLimit }) : undefined

  const confirmSignOut = () =>
    Alert.alert(t('auth.logout'), undefined, [
      { text: t('settings.cancel'), style: 'cancel' },
      { text: t('auth.logout'), style: 'destructive', onPress: () => void signOut() },
    ])

  type Tab = 'general' | 'personalization' | 'account' | 'data' | 'skills' | 'permissions'
  /** Whether a row is left by what was typed: by its name, or by the words of the web's tab it is on. */
  const found = (label: string, tab?: Tab) => matchesSetting(query, label, tab ? t(`settings.keywords.${tab}`) : '')
  const row = (label: string, tab: Tab | undefined, element: ReactElement) => (found(label, tab) ? element : null)

  const groups: { key: string; title?: string; rows: (ReactElement | null)[] }[] = [
    {
      key: 'general',
      title: t('settings.general.section'),
      rows: [
        row(
          t('settings.general.theme'),
          'general',
          <Row key="theme" icon={icon(SunMoon)} label={t('settings.general.theme')} value={themeName(theme)} onPress={() => setPicking('theme')} />,
        ),
        row(
          t('settings.general.language'),
          'general',
          <Row key="language" icon={icon(Languages)} label={t('settings.general.language')} value={languageName(language)} onPress={() => setPicking('language')} />,
        ),
      ],
    },
    {
      key: 'personalization',
      title: t('settings.tabs.personalization'),
      rows: [
        row(
          t('settings.personalization.instructions'),
          'personalization',
          <Row key="instructions" icon={icon(NotebookPen)} label={t('settings.personalization.instructions')} onPress={() => router.push('/settings/personalization')} />,
        ),
        row(
          t('settings.memory.title'),
          'personalization',
          <Row key="memory" icon={icon(Brain)} label={t('settings.memory.title')} value={memoryCount} onPress={() => router.push('/settings/memory')} />,
        ),
      ],
    },
    {
      key: 'abilities',
      rows: [
        row(
          t('settings.tabs.skills'),
          'skills',
          <Row key="skills" icon={icon(BookOpen)} label={t('settings.tabs.skills')} onPress={() => router.push('/settings/skills')} />,
        ),
        row(
          t('settings.tabs.permissions'),
          'permissions',
          <Row
            key="permissions"
            icon={icon(ShieldCheck)}
            label={t('settings.tabs.permissions')}
            value={personalization.data ? t(`settings.permissions.${personalization.data.pluginCalls}`) : undefined}
            onPress={() => router.push('/settings/permissions')}
          />,
        ),
      ],
    },
    {
      key: 'data',
      rows: [
        row(t('settings.tabs.data'), 'data', <Row key="data" icon={icon(Database)} label={t('settings.tabs.data')} onPress={() => router.push('/settings/data')} />),
        row(t('mobile.settings.about'), undefined, <Row key="about" icon={icon(Info)} label={t('mobile.settings.about')} onPress={() => router.push('/settings/about')} />),
      ],
    },
    {
      key: 'out',
      rows: [
        row(
          t('auth.logout'),
          undefined,
          <Row key="out" icon={<LogOut size={22} color={colors.errInk} />} label={t('auth.logout')} danger onPress={confirmSignOut} chevron={false} />,
        ),
      ],
    },
  ]
  const shown = groups.map((group) => ({ ...group, rows: group.rows.filter((item) => item !== null) })).filter((group) => group.rows.length > 0)
  const profile = found(t('settings.tabs.account'), 'account')

  return (
    <SettingsPage title={t('settings.title')}>
      <SearchField value={query} onChange={setQuery} placeholder={t('settings.search')} />

      {profile ? (
        <Group>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/settings/account')}
            style={({ pressed }) => [styles.profile, pressed && { backgroundColor: colors.press }]}
          >
            <UserAvatar id={user.id} name={user.name} email={user.email} src={user.avatarUrl} size={52} />
            <View style={styles.who}>
              <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>
                {user.name}
              </Text>
              <Text style={[styles.email, { color: colors.text2 }]} numberOfLines={1}>
                {user.email}
              </Text>
            </View>
            <ChevronRight size={18} color={colors.text3} />
          </Pressable>
        </Group>
      ) : null}

      {shown.map((group) => (
        <Group key={group.key} title={group.title}>
          {group.rows}
        </Group>
      ))}

      {!profile && shown.length === 0 ? <Help>{t('settings.no-results')}</Help> : null}

      <Sheet open={picking === 'theme'} onClose={() => setPicking(null)} title={t('settings.general.theme')}>
        {themes.map((value) => (
          <SheetOption
            key={value}
            label={themeName(value)}
            selected={value === theme}
            onPress={() => {
              setTheme(value)
              setPicking(null)
            }}
          />
        ))}
      </Sheet>
      <Sheet open={picking === 'language'} onClose={() => setPicking(null)} title={t('settings.general.language')}>
        {languages.map((value) => (
          <SheetOption
            key={value}
            label={languageName(value)}
            selected={value === language}
            onPress={() => {
              setLanguage(value)
              setPicking(null)
            }}
          />
        ))}
      </Sheet>
    </SettingsPage>
  )
}

const styles = StyleSheet.create({
  profile: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, paddingVertical: 10 },
  who: { flex: 1 },
  name: { fontSize: 18, lineHeight: 25, fontWeight: '600' },
  email: { fontSize: 14, lineHeight: 21 },
})
