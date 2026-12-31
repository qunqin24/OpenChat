import { ChevronRight } from 'lucide-react-native'
import { Children, isValidElement, type ReactNode } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { HEADER, PageHeader, PageTitle, useTitlePassed } from '@/components/Header'
import { useColors } from '@/theme'

/** From the page's edge to what is on it. */
const EDGE = 20

/**
 * A settings page: the header (PageHeader) floating over it with the way back,
 * its title as its first line, and what it holds, scrolling clear of the
 * keyboard. `foot` stays under the scroll, for a page's one Save.
 */
export function SettingsPage({ title, right, foot, children }: { title: string; right?: ReactNode; foot?: ReactNode; children: ReactNode }) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { passed, onScroll } = useTitlePassed()
  return (
    <View style={[styles.page, { backgroundColor: colors.bg }]}>
      <KeyboardAwareScrollView
        bottomOffset={24}
        keyboardShouldPersistTaps="handled"
        onScroll={onScroll}
        scrollEventThrottle={32}
        contentContainerStyle={[styles.body, { paddingTop: insets.top + HEADER + 14, paddingBottom: (foot ? 16 : insets.bottom) + 24 }]}
      >
        <PageTitle>{title}</PageTitle>
        {children}
      </KeyboardAwareScrollView>
      <PageHeader title={title} passed={passed} right={right} />
      {foot ? <View style={[styles.foot, { paddingBottom: insets.bottom + 12 }]}>{foot}</View> : null}
    </View>
  )
}

/**
 * Rows that belong together, with a quiet heading: straight on the page, a
 * hairline between one and the next that starts where their words do.
 */
export function Group({ title, note, children }: { title?: string; note?: string; children: ReactNode }) {
  const colors = useColors()
  const rows = Children.toArray(children)
  return (
    <View>
      {title ? <Text style={[styles.groupTitle, { color: colors.text2 }]}>{title}</Text> : null}
      <View style={styles.rows}>
        {rows.map((row, i) => (
          <View key={isValidElement(row) ? row.key : i}>
            {i > 0 ? <View style={[styles.rule, { backgroundColor: colors.line }, hasIcon(row) && styles.ruleAfterIcon]} /> : null}
            {row}
          </View>
        ))}
      </View>
      {note ? <Text style={[styles.note, { color: colors.text2 }]}>{note}</Text> : null}
    </View>
  )
}

const hasIcon = (row: ReactNode) => isValidElement<{ icon?: ReactNode }>(row) && Boolean(row.props.icon)

/** One line of a group: what it is, what it is set to, and where tapping it goes. */
export function Row({
  icon,
  label,
  value,
  onPress,
  danger,
  disabled,
  right,
  chevron = Boolean(onPress),
}: {
  icon?: ReactNode
  label: string
  value?: string
  onPress?: () => void
  danger?: boolean
  disabled?: boolean
  right?: ReactNode
  chevron?: boolean
}) {
  const colors = useColors()
  return (
    <Pressable
      disabled={!onPress || disabled}
      onPress={onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.press }, disabled && styles.disabled]}
    >
      {icon}
      <Text style={[styles.rowLabel, { color: danger ? colors.errInk : colors.text }]} numberOfLines={1}>
        {label}
      </Text>
      {value ? (
        <Text style={[styles.rowValue, { color: colors.text2 }]} numberOfLines={1}>
          {value}
        </Text>
      ) : null}
      {right}
      {chevron ? <ChevronRight size={18} color={colors.text3} /> : null}
    </Pressable>
  )
}

/** A page with nothing on it yet: a mark, what will be here, and the way to add the first. */
export function EmptyState({ icon, text, action }: { icon: ReactNode; text: string; action?: ReactNode }) {
  const colors = useColors()
  return (
    <View style={styles.empty}>
      <View style={[styles.emptyIcon, { backgroundColor: colors.bubble }]}>{icon}</View>
      <Text style={[styles.emptyText, { color: colors.text2 }]}>{text}</Text>
      {action}
    </View>
  )
}

/** Prose under a heading: what a section is for. */
export function Help({ children, tone }: { children: ReactNode; tone?: 'error' | 'warning' }) {
  const colors = useColors()
  const color = tone === 'error' ? colors.errInk : tone === 'warning' ? colors.warning : colors.text3
  return <Text style={[styles.help, { color }]}>{children}</Text>
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  body: { paddingHorizontal: EDGE, gap: 24 },
  foot: { paddingHorizontal: EDGE, paddingTop: 8 },
  groupTitle: { fontSize: 13, lineHeight: 20, fontWeight: '500', marginBottom: 2 },
  // Out to the page's edges, so a row lights up across the whole width.
  rows: { marginHorizontal: -EDGE },
  rule: { height: StyleSheet.hairlineWidth, marginHorizontal: EDGE },
  ruleAfterIcon: { marginLeft: EDGE + 36 },
  note: { fontSize: 13, lineHeight: 19, marginTop: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 56, paddingHorizontal: EDGE, paddingVertical: 10 },
  rowLabel: { flex: 1, fontSize: 16 },
  rowValue: { fontSize: 14, maxWidth: '55%' },
  disabled: { opacity: 0.5 },
  empty: { alignItems: 'center', gap: 14, paddingTop: 48, paddingHorizontal: 24 },
  emptyIcon: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center' },
  emptyText: { fontSize: 14, lineHeight: 21, textAlign: 'center', marginBottom: 6 },
  help: { fontSize: 13, lineHeight: 19 },
})
