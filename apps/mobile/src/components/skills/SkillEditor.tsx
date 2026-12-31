import type { SkillFile } from '@openchat/api-client'
import { FilePlus2, History, Trash2, X } from 'lucide-react-native'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { skillFilePath, skillTemplate, sortSkillFiles } from '@openchat/chat-core/skills'

import { Button } from '@/components/Button'
import { HeaderIcon } from '@/components/Header'
import { Sheet, SheetOption } from '@/components/Sheet'
import { TextInput } from '@/components/TextInput'
import { fetchSkillVersion, useSaveSkill, useSkill, useSkillErrorText, useSkillVersions } from '@/hooks/skills'
import { lowerKeyboardOr } from '@/lib/back'
import { useColors } from '@/theme'

interface Props {
  /** The skill opened, or null for a new one. */
  id: string | null
  /** Looking only: personal skills are turned off, so nothing can be saved. */
  readOnly: boolean
  onClose: () => void
}

/**
 * Writing a skill (the web's SkillEditor), full screen: its files in a line
 * across the top - SKILL.md first, which stays - and the chosen one's text
 * below. The name and description are SKILL.md's frontmatter, and the server
 * says what is wrong with them.
 */
export function SkillEditor({ id, readOnly, onClose }: Props) {
  const { t } = useTranslation()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const skill = useSkill(id)

  if (id === null) {
    const template = skillTemplate('my-skill', t('settings.skills.template-description'), t('settings.skills.template-body'))
    return <Editor id={null} initial={template} readOnly={readOnly} onClose={onClose} />
  }
  if (skill.data) return <Editor id={id} initial={skill.data.files} readOnly={readOnly} onClose={onClose} />
  return (
    <Modal visible animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <View style={[styles.page, { backgroundColor: colors.bg, paddingTop: insets.top }]}>
        <View style={styles.bar}>
          <HeaderIcon onPress={onClose} label={t('settings.close')}>
            <X size={22} color={colors.text} />
          </HeaderIcon>
        </View>
        <View style={styles.wait}>
          {skill.isError ? (
            <>
              <Text style={[styles.hint, { color: colors.text2 }]}>{t('settings.load-failed')}</Text>
              <Button kind="secondary" label={t('settings.retry')} onPress={() => void skill.refetch()} />
            </>
          ) : (
            <ActivityIndicator color={colors.text3} />
          )}
        </View>
      </View>
    </Modal>
  )
}

function Editor({ id, initial, readOnly, onClose }: { id: string | null; initial: SkillFile[]; readOnly: boolean; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const save = useSaveSkill()
  const errorText = useSkillErrorText()
  // As it was when opened: a refetch underneath must not move what "changed" means.
  const [start] = useState(() => sortSkillFiles(initial))
  const [files, setFiles] = useState(start)
  const [current, setCurrent] = useState('SKILL.md')
  const [adding, setAdding] = useState<string | null>(null)
  const [picking, setPicking] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string>()
  const versions = useSkillVersions(id)

  const file = files.find((f) => f.path === current) ?? files[0]
  const changed = JSON.stringify(files) !== JSON.stringify(start)
  const ready = !readOnly && (id === null || changed) && !save.isPending

  const close = () => {
    if (!changed) return onClose()
    Alert.alert(t('mobile.skills.discard-title'), undefined, [
      { text: t('mobile.skills.keep-editing'), style: 'cancel' },
      { text: t('mobile.skills.discard'), style: 'destructive', onPress: onClose },
    ])
  }

  const edit = (content: string) => {
    setError(undefined)
    setFiles((list) => list.map((f) => (f.path === file?.path ? { ...f, content } : f)))
  }

  const addFile = () => {
    const path = skillFilePath(adding ?? '')
    setAdding(null)
    if (!path) return
    setFiles((list) => (list.some((f) => f.path === path) ? list : sortSkillFiles([...list, { path, content: '' }])))
    setCurrent(path)
  }

  const confirmRemove = (path: string) =>
    Alert.alert(t('mobile.skills.remove-file-title', { path }), undefined, [
      { text: t('settings.cancel'), style: 'cancel' },
      {
        text: t('settings.skills.delete'),
        style: 'destructive',
        onPress: () => {
          setFiles((list) => list.filter((f) => f.path !== path))
          setCurrent('SKILL.md')
        },
      },
    ])

  // An earlier version loaded into the editor: saving it makes it the current one again.
  const load = async (versionId: string) => {
    if (!id) return
    setLoading(true)
    try {
      const version = await fetchSkillVersion(id, versionId)
      setFiles(sortSkillFiles(version.files))
      setCurrent('SKILL.md')
      setError(undefined)
    } catch (failure) {
      setError(errorText(failure))
    } finally {
      setLoading(false)
    }
  }
  const pick = (versionId: string) => {
    setPicking(false)
    if (!changed) return void load(versionId)
    Alert.alert(t('mobile.skills.replace-title'), t('mobile.skills.replace-body'), [
      { text: t('settings.cancel'), style: 'cancel' },
      { text: t('mobile.skills.load'), style: 'destructive', onPress: () => void load(versionId) },
    ])
  }

  const submit = async () => {
    if (!ready) return
    try {
      await save.mutateAsync({ id, files })
      onClose()
    } catch (failure) {
      setError(errorText(failure))
    }
  }

  const when = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })
  const title = t(readOnly ? 'mobile.skills.view' : id === null ? 'settings.skills.new' : 'settings.skills.edit')
  return (
    <Modal visible animationType="slide" onRequestClose={() => lowerKeyboardOr(close)} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView behavior="padding" style={[styles.page, { backgroundColor: colors.bg, paddingTop: insets.top }]}>
        <View style={styles.bar}>
          <HeaderIcon onPress={close} label={t('settings.close')}>
            <X size={22} color={colors.text} />
          </HeaderIcon>
          <Text style={[styles.title, { color: colors.text }]} numberOfLines={1} accessibilityRole="header">
            {title}
          </Text>
          {!readOnly && (versions.data?.length ?? 0) > 1 ? (
            <HeaderIcon onPress={() => setPicking(true)} label={t('settings.skills.versions')} disabled={loading}>
              <History size={21} color={colors.text} />
            </HeaderIcon>
          ) : (
            <View style={styles.spacer} />
          )}
        </View>

        <View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.files}>
            {files.map((f) => {
              const on = f.path === file?.path
              return (
                <View key={f.path} style={[styles.file, { backgroundColor: on ? colors.field : 'transparent' }]}>
                  <Pressable style={styles.fileName} onPress={() => setCurrent(f.path)} accessibilityRole="tab" accessibilityState={{ selected: on }}>
                    <Text style={[styles.fileText, { color: on ? colors.text : colors.text2 }]}>{f.path}</Text>
                  </Pressable>
                  {on && !readOnly && f.path !== 'SKILL.md' ? (
                    <Pressable style={styles.fileRemove} onPress={() => confirmRemove(f.path)} accessibilityLabel={t('settings.skills.remove-file', { path: f.path })}>
                      <Trash2 size={15} color={colors.text2} />
                    </Pressable>
                  ) : null}
                </View>
              )
            })}
            {!readOnly ? (
              <Pressable style={styles.add} onPress={() => setAdding('')} accessibilityRole="button">
                <FilePlus2 size={16} color={colors.text2} />
                <Text style={[styles.fileText, { color: colors.text2 }]}>{t('settings.skills.add-file')}</Text>
              </Pressable>
            ) : null}
          </ScrollView>
        </View>
        {adding !== null ? (
          <TextInput
            style={[styles.path, { color: colors.text, backgroundColor: colors.field }]}
            value={adding}
            onChangeText={setAdding}
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="references/guide.md"
            placeholderTextColor={colors.text3}
            accessibilityLabel={t('settings.skills.file-path')}
            returnKeyType="done"
            onSubmitEditing={addFile}
            onBlur={addFile}
          />
        ) : null}

        <View style={styles.body}>
          <TextInput
            // One field per file, so the caret and the scroll are each file's own.
            key={file?.path}
            style={[styles.area, { color: colors.text, backgroundColor: colors.field }]}
            value={file?.content ?? ''}
            onChangeText={edit}
            editable={!readOnly && !loading}
            multiline
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel={file?.path}
          />
          {error ? (
            <Text style={[styles.hint, { color: colors.errInk }]} accessibilityLiveRegion="polite">
              {error}
            </Text>
          ) : (
            <Text style={[styles.hint, { color: colors.text3 }]}>{readOnly ? t('settings.skills.personal-off') : t('mobile.skills.editor-hint')}</Text>
          )}
        </View>

        {/* The inset is here, not on the KeyboardAvoidingView: in padding mode it sets paddingBottom itself. */}
        <View style={[styles.foot, { paddingBottom: insets.bottom + 8 }]}>
          {!readOnly ? <Button label={t('settings.save')} onPress={() => void submit()} disabled={!ready} busy={save.isPending} /> : null}
        </View>

        <Sheet open={picking} onClose={() => setPicking(false)} title={t('settings.skills.versions')}>
          {versions.data?.map((version) => (
            <SheetOption
              key={version.id}
              label={when.format(new Date(version.createdAt))}
              detail={version.current ? t('settings.skills.current') : undefined}
              onPress={() => pick(version.id)}
            />
          ))}
        </Sheet>
      </KeyboardAvoidingView>
    </Modal>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  bar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 4 },
  title: { flex: 1, fontSize: 17, fontWeight: '600', textAlign: 'center' },
  spacer: { width: 44, height: 44 },
  wait: { flex: 1, justifyContent: 'center', gap: 12, paddingHorizontal: 32 },
  files: { gap: 4, paddingHorizontal: 20 },
  file: { flexDirection: 'row', alignItems: 'center', borderRadius: 999 },
  fileName: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 14 },
  fileText: { fontSize: 14 },
  fileRemove: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center' },
  add: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: 14 },
  path: { height: 46, borderRadius: 23, paddingHorizontal: 16, fontSize: 15, marginHorizontal: 20, marginTop: 8 },
  body: { flex: 1, paddingHorizontal: 20, paddingTop: 10, gap: 8 },
  area: { flex: 1, borderRadius: 16, padding: 14, fontFamily: 'monospace', fontSize: 13, lineHeight: 20, textAlignVertical: 'top' },
  hint: { fontSize: 13, lineHeight: 19 },
  foot: { paddingHorizontal: 20, paddingTop: 8 },
})
