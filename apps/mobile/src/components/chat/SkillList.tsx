import type { AvailableSkill } from '@openchat/api-client'
import { BookOpen, Check, X } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'

import { useColors } from '@/theme'

/** The skills a message can pick, as the composer has them. */
export interface SkillChoices {
  picked: string[]
  /** Undefined while they are not known. */
  available?: AvailableSkill[]
  /** They could not be fetched. */
  failed: boolean
  onRetry: () => void
  onPick: (name: string) => void
}

/** Whether a skill is what was typed: in its name or in what it says it does. */
export const matchesSkill = (skill: AvailableSkill, query: string) =>
  `${skill.name} ${skill.description}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())

/** The skills to pick from, with every way there can be none: on their way, not fetched, none at all, none matching. */
export function SkillRows({ skills, query, onPick }: { skills: SkillChoices; query: string; onPick: (name: string) => void }) {
  const { t } = useTranslation()
  const colors = useColors()
  const { available } = skills
  if (!available) {
    return skills.failed ? (
      <Pressable style={styles.note} onPress={skills.onRetry} accessibilityRole="button">
        <Text style={[styles.noteText, { color: colors.text2 }]}>
          {t('mobile.network')} · {t('mobile.retry')}
        </Text>
      </Pressable>
    ) : (
      <ActivityIndicator style={styles.note} color={colors.text3} />
    )
  }
  const shown = available.filter((skill) => matchesSkill(skill, query))
  if (shown.length === 0) {
    return (
      <Text style={[styles.note, styles.noteText, { color: colors.text3 }]}>
        {t(available.length === 0 ? 'mobile.composer-skills.empty' : 'mobile.composer-skills.no-match')}
      </Text>
    )
  }
  return shown.map((skill) => {
    const picked = skills.picked.includes(skill.name)
    return (
      <Pressable
        key={skill.name}
        disabled={picked}
        onPress={() => onPick(skill.name)}
        accessibilityRole="button"
        accessibilityState={{ selected: picked, disabled: picked }}
        style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.press }]}
      >
        <BookOpen size={18} color={colors.text2} />
        <View style={styles.body}>
          <Text style={[styles.name, { color: picked ? colors.text3 : colors.text }]} numberOfLines={1}>
            /{skill.name}
          </Text>
          <Text style={[styles.detail, { color: colors.text3 }]} numberOfLines={1}>
            {skill.description}
          </Text>
        </View>
        {picked ? <Check size={16} color={colors.text3} /> : null}
      </Pressable>
    )
  })
}

/** The list that opens in the message box as a / is typed, narrowed by what follows it. */
export function SkillList({ skills, query, onPick, onClose }: { skills: SkillChoices; query: string; onPick: (name: string) => void; onClose: () => void }) {
  const { t } = useTranslation()
  const colors = useColors()
  return (
    <View style={[styles.list, { borderBottomColor: colors.line }]}>
      <View style={styles.head}>
        <Text style={[styles.title, { color: colors.text3 }]}>{t('settings.skills.title')}</Text>
        <Pressable hitSlop={8} onPress={onClose} accessibilityRole="button" accessibilityLabel={t('mobile.composer-skills.close')} style={styles.close}>
          <X size={16} color={colors.text3} />
        </Pressable>
      </View>
      <ScrollView style={styles.scroll} keyboardShouldPersistTaps="always" nestedScrollEnabled>
        <SkillRows skills={{ ...skills, available: skills.available?.filter((s) => !skills.picked.includes(s.name)) }} query={query} onPick={onPick} />
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  list: { borderBottomWidth: StyleSheet.hairlineWidth },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 12 },
  title: { fontSize: 13 },
  close: { width: 36, height: 32, alignItems: 'center', justifyContent: 'center' },
  // Three rows and a bit, so there is visibly more.
  scroll: { maxHeight: 176 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16 },
  body: { flex: 1, gap: 1 },
  name: { fontSize: 15 },
  detail: { fontSize: 13, lineHeight: 18 },
  note: { padding: 16 },
  noteText: { textAlign: 'center', fontSize: 14 },
})
