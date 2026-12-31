import { OpenChatError, type Skill } from '@openchat/api-client'
import * as DocumentPicker from 'expo-document-picker'
import { BookOpen, Download, MoreHorizontal, Pencil, Plus, Trash2, Upload } from 'lucide-react-native'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native'

import { Button } from '@/components/Button'
import { ContextMenu, type ContextMenuAt } from '@/components/ContextMenu'
import { HeaderIcon } from '@/components/Header'
import { EmptyState, Group, Help, SettingsPage } from '@/components/settings/parts'
import { SkillEditor } from '@/components/skills/SkillEditor'
import { Toggle } from '@/components/Toggle'
import { exportSkill, useDeleteSkill, useImportSkills, useMySkills, useSetSkillEnabled, useSkillErrorText } from '@/hooks/skills'
import { toast } from '@/lib/toast'
import { useColors } from '@/theme'

/**
 * A person's skills (the web's SkillsTab): their own with a switch each, to
 * write, import, export and delete; the site's below, read only. A change
 * reaches new conversations only.
 */
export default function SkillsScreen() {
  const { t, i18n } = useTranslation()
  const colors = useColors()
  const skills = useMySkills()
  const importer = useImportSkills()
  const toggle = useSetSkillEnabled()
  const remove = useDeleteSkill()
  const errorText = useSkillErrorText()
  // The skill in the editor: its id, null for a new one, undefined when closed.
  const [editing, setEditing] = useState<string | null | undefined>(undefined)
  const [menu, setMenu] = useState<ContextMenuAt | null>(null)

  const data = skills.data
  const allowed = data?.allowed === true
  const full = data ? data.items.length >= data.limit : true
  const day = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' })

  const importFile = async () => {
    const picked = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true })
    const asset = picked.canceled ? undefined : picked.assets[0]
    if (!asset) return
    importer.mutate(
      { uri: asset.uri, name: asset.name, size: asset.size },
      {
        onSuccess: (result) => {
          const notes = [
            ...result.failed.map((failed) =>
              t('settings.skills.import-failed-one', {
                name: failed.name,
                reason: errorText(new OpenChatError(400, { code: failed.code, message: failed.message })),
              }),
            ),
            ...(result.skipped.length > 0 ? [t('settings.skills.import-skipped', { count: result.skipped.length })] : []),
          ]
          const done = result.created.length > 0 ? t('settings.skills.imported', { count: result.created.length }) : undefined
          // Several lines do not fit a toast.
          if (notes.length > 0) Alert.alert(t('mobile.skills.import-results'), [done, ...notes].filter(Boolean).join('\n\n'))
          else if (done) toast.info(done)
        },
        onError: (failure) => toast.error(errorText(failure)),
      },
    )
  }

  const confirmDelete = (skill: Skill) =>
    Alert.alert(t('settings.skills.delete-confirm'), skill.name, [
      { text: t('settings.cancel'), style: 'cancel' },
      {
        text: t('settings.skills.delete'),
        style: 'destructive',
        onPress: () => remove.mutate(skill.id, { onError: (failure) => toast.error(errorText(failure)) }),
      },
    ])

  const openMenu = (skill: Skill, x: number, y: number) =>
    setMenu({
      x,
      y,
      items: [
        { key: 'edit', label: t(allowed ? 'settings.skills.edit' : 'mobile.skills.view'), icon: Pencil, onPress: () => setEditing(skill.id) },
        {
          key: 'export',
          label: t('settings.skills.export'),
          icon: Download,
          onPress: () => void exportSkill(skill.id, skill.name).catch(() => toast.error(t('mobile.skills.export-failed'))),
        },
        { key: 'delete', label: t('settings.skills.delete'), icon: Trash2, danger: true, onPress: () => confirmDelete(skill) },
      ],
    })

  return (
    <SettingsPage
      title={t('settings.skills.title')}
      right={
        data ? (
          <HeaderIcon disabled={!allowed || full} onPress={() => setEditing(null)} label={t('settings.skills.new')}>
            <Plus size={22} color={colors.text} />
          </HeaderIcon>
        ) : undefined
      }
    >
      {skills.isPending ? (
        <ActivityIndicator color={colors.text3} accessibilityLabel={t('state.loading')} />
      ) : !data ? (
        <View style={styles.failed}>
          <Help tone="error">{t('settings.load-failed')}</Help>
          <Button kind="secondary" label={t('settings.retry')} onPress={() => void skills.refetch()} />
        </View>
      ) : (
        <>
          <View style={styles.intro}>
            <Help>{t('settings.skills.description')}</Help>
            {!data.enabled ? (
              <Help tone="warning">{t('settings.skills.admin-off')}</Help>
            ) : !allowed ? (
              <Help tone="warning">{t('settings.skills.personal-off')}</Help>
            ) : null}
            <Help>{t('settings.skills.pinned')}</Help>
          </View>
          <View style={styles.manage}>
            <Button
              compact
              kind="secondary"
              label={t('settings.skills.import')}
              icon={<Upload size={16} color={colors.text} />}
              disabled={!allowed || full}
              busy={importer.isPending}
              onPress={() => void importFile().catch(() => toast.error(t('settings.skills.error.failed')))}
            />
            <Text style={[styles.meta, { color: colors.text3 }]}>{t('settings.skills.count', { n: data.items.length, max: data.limit })}</Text>
          </View>

          {data.items.length === 0 ? (
            <EmptyState
              icon={<BookOpen size={26} color={colors.text2} />}
              text={t('settings.skills.empty')}
              action={allowed ? <Button label={t('settings.skills.new')} onPress={() => setEditing(null)} /> : undefined}
            />
          ) : (
            <Group>
              {data.items.map((skill) => (
                <View key={skill.id} style={styles.row}>
                  <Pressable
                    style={styles.main}
                    accessibilityRole="button"
                    onPress={() => setEditing(skill.id)}
                    onLongPress={({ nativeEvent }) => openMenu(skill, nativeEvent.pageX, nativeEvent.pageY)}
                  >
                    <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>
                      {skill.name}
                    </Text>
                    {skill.blocked ? <Text style={[styles.meta, { color: colors.warning }]}>{t('settings.skills.blocked')}</Text> : null}
                    <Text style={[styles.description, { color: colors.text2 }]} numberOfLines={2}>
                      {skill.description}
                    </Text>
                    <Text style={[styles.meta, { color: colors.text3 }]}>{day.format(new Date(skill.updatedAt))}</Text>
                  </Pressable>
                  <Toggle
                    label={t('settings.skills.enabled', { name: skill.name })}
                    value={skill.enabled}
                    disabled={toggle.isPending || (!allowed && !skill.enabled)}
                    onValueChange={(enabled) => toggle.mutate({ id: skill.id, enabled }, { onError: (failure) => toast.error(errorText(failure)) })}
                  />
                  <Pressable
                    style={styles.more}
                    onPress={(event) => openMenu(skill, event.nativeEvent.pageX, event.nativeEvent.pageY)}
                    accessibilityRole="button"
                    accessibilityLabel={t('mobile.skills.actions', { name: skill.name })}
                  >
                    <MoreHorizontal size={20} color={colors.text2} />
                  </Pressable>
                </View>
              ))}
            </Group>
          )}

          {data.site.length + data.builtin.length > 0 ? (
            <Group title={t('settings.skills.site')} note={t('settings.skills.site-description')}>
              {data.site.map((skill) => (
                <View key={skill.id} style={styles.shared}>
                  <Text style={[styles.name, { color: colors.text }]}>{skill.name}</Text>
                  <Text style={[styles.description, { color: colors.text2 }]} numberOfLines={3}>{skill.description}</Text>
                </View>
              ))}
              {data.builtin.map((skill) => (
                <View key={skill.name} style={styles.shared}>
                  <Text style={[styles.name, { color: colors.text }]}>
                    {skill.name}
                    <Text style={[styles.meta, { color: colors.text3 }]}> {t('settings.skills.builtin')}</Text>
                  </Text>
                  <Text style={[styles.description, { color: colors.text2 }]} numberOfLines={3}>{skill.description}</Text>
                </View>
              ))}
            </Group>
          ) : null}
        </>
      )}
      <ContextMenu menu={menu} onClose={() => setMenu(null)} />
      {editing !== undefined ? <SkillEditor id={editing} readOnly={!allowed} onClose={() => setEditing(undefined)} /> : null}
    </SettingsPage>
  )
}

const styles = StyleSheet.create({
  failed: { gap: 10 },
  intro: { gap: 8 },
  manage: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingLeft: 20, paddingRight: 8, paddingVertical: 10 },
  main: { flex: 1, gap: 2, minHeight: 44, justifyContent: 'center', paddingRight: 8 },
  name: { fontSize: 16, lineHeight: 23 },
  description: { fontSize: 13, lineHeight: 19 },
  meta: { fontSize: 12, lineHeight: 18 },
  more: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  shared: { gap: 2, paddingHorizontal: 20, paddingVertical: 10 },
})
