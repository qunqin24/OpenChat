import { ChevronDown, Route } from 'lucide-react-native'
import { useRef, useState, type ComponentRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { useKeyboardState } from 'react-native-keyboard-controller'
import Animated, { FadeIn, useReducedMotion } from 'react-native-reanimated'

import type { OutlineEntry } from '@openchat/chat-core/outline'

import { Press } from '@/components/Press'
import { SearchField } from '@/components/SearchField'
import { Sheet } from '@/components/Sheet'
import { useColors } from '@/theme'

/** From this many questions on, they are searched rather than only scrolled. */
const SEARCH_FROM = 8
/** What the sheet takes besides the list: its head, the search and the foot. */
const CHROME = 180
/** Left above the question being read when the list opens on it. */
const ABOVE = 80

interface Props {
  open: boolean
  onClose: () => void
  /** The loaded questions, oldest first (chat-core `turnOutline`). */
  entries: OutlineEntry[]
  /** The key of the one being read, marked and shown as the list opens. */
  reading: string | null
  /** A question was tapped; the sheet is to close. */
  onPick: (key: string) => void
  /** The transcript itself is on its way, or could not be read. */
  loading?: boolean
  failed?: boolean
  onRetry?: () => void
  /** Older pages the transcript has not loaded. */
  hasOlder?: boolean
  loadingOlder?: boolean
  olderFailed?: boolean
  onLoadOlder?: () => void
  /** Given to administrators: the conversation's trace. */
  onOpenTrace?: () => void
}

/**
 * The conversation at a glance (the web's TurnNavigator, whose lines at the
 * edge need a pointer): a sheet of what the person asked, each with the start
 * of the answer; a tap goes there. `useTurnNavigation` supplies the sheet's
 * first five props, `NavigatorTitle` is what opens it.
 */
export function TurnNavigator(props: Props) {
  const { t } = useTranslation()
  const colors = useColors()
  const { open, onClose, onOpenTrace } = props
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t('chat.outline')}
      foot={
        onOpenTrace ? (
          <Press
            tint={colors.press}
            scale={0.98}
            accessibilityRole="button"
            onPress={() => {
              onClose()
              onOpenTrace()
            }}
            style={styles.trace}
          >
            <Route size={18} color={colors.text} />
            <Text style={[styles.traceText, { color: colors.text }]}>{t('trace.title')}</Text>
          </Press>
        ) : undefined
      }
    >
      {/* Made afresh each time the sheet comes up, so the search starts empty. */}
      <Questions {...props} />
    </Sheet>
  )
}

function Questions({ entries, reading, onPick, loading, failed, onRetry, hasOlder, loadingOlder, olderFailed, onLoadOlder }: Props) {
  const { t } = useTranslation()
  const colors = useColors()
  const { height } = useWindowDimensions()
  const keyboard = useKeyboardState((state) => state.height)
  const [search, setSearch] = useState('')
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null)
  const placed = useRef(false)
  const needle = search.trim().toLowerCase()
  const shown = needle ? entries.filter((e) => `${e.question}\n${e.answer}`.toLowerCase().includes(needle)) : entries

  if (entries.length === 0) {
    if (loading) return <ActivityIndicator style={styles.state} color={colors.text3} accessibilityLabel={t('state.loading')} />
    if (failed) {
      return (
        <Pressable style={styles.more} onPress={onRetry} accessibilityRole="button">
          <Text style={[styles.quiet, { color: colors.text2 }]}>{t('mobile.turn-navigator.failed')}</Text>
        </Pressable>
      )
    }
  }

  return (
    <View>
      {entries.length >= SEARCH_FROM || search ? (
        <View style={styles.search}>
          <SearchField value={search} onChange={setSearch} placeholder={t('mobile.turn-navigator.search')} />
        </View>
      ) : null}
      <ScrollView
        ref={scroll}
        nestedScrollEnabled
        keyboardShouldPersistTaps="handled"
        style={{ maxHeight: Math.max(160, (height - keyboard) * 0.75 - CHROME) }}
      >
        {hasOlder ? (
          <Pressable style={styles.more} disabled={loadingOlder} onPress={onLoadOlder} accessibilityRole="button">
            {loadingOlder ? (
              <ActivityIndicator size="small" color={colors.text3} accessibilityLabel={t('state.loading')} />
            ) : (
              <Text style={[styles.quiet, { color: colors.text2 }]}>{t(olderFailed ? 'mobile.turn-navigator.failed' : 'mobile.turn-navigator.older')}</Text>
            )}
          </Pressable>
        ) : null}
        {shown.length === 0 ? (
          <Text style={[styles.quiet, styles.state, { color: colors.text3 }]}>{t(needle ? 'settings.no-results' : 'mobile.turn-navigator.empty')}</Text>
        ) : null}
        {shown.map((entry) => (
          // In a view of its own, whose place is the row's place in the list.
          <View
            key={entry.key}
            onLayout={(event) => {
              if (entry.key !== reading || placed.current) return
              placed.current = true
              scroll.current?.scrollTo({ y: Math.max(0, event.nativeEvent.layout.y - ABOVE), animated: false })
            }}
          >
            <Pressable
              onPress={() => onPick(entry.key)}
              accessibilityRole="button"
              accessibilityState={{ selected: entry.key === reading }}
              style={({ pressed }) => [styles.entry, { backgroundColor: pressed ? colors.press : entry.key === reading ? colors.field : 'transparent' }]}
            >
              <Text style={[styles.question, { color: colors.text }, entry.key === reading && styles.current]} numberOfLines={2}>
                {entry.question}
              </Text>
              {entry.answer ? (
                <Text style={[styles.answer, { color: colors.text3 }]} numberOfLines={2}>
                  {entry.answer}
                </Text>
              ) : null}
            </Pressable>
          </View>
        ))}
      </ScrollView>
    </View>
  )
}

/**
 * The conversation's title in the chat's header, which opens the navigator:
 * in the middle of the screen, as far from either side as `inset`.
 */
export function NavigatorTitle({ title, top, inset, onPress }: { title: string; top: number; inset: number; onPress: () => void }) {
  const { t } = useTranslation()
  const colors = useColors()
  const reduced = useReducedMotion()
  return (
    <Animated.View key={title} entering={reduced ? undefined : FadeIn.duration(220)} style={[styles.titlePlace, { top, left: inset, right: inset }]}>
      <Press
        onPress={onPress}
        tint={colors.press}
        scale={0.97}
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityHint={t('chat.outline')}
        style={styles.titleButton}
      >
        <Text style={[styles.title, { color: colors.text }]} numberOfLines={1}>
          {title}
        </Text>
        <ChevronDown size={14} color={colors.text3} />
      </Press>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  titlePlace: { position: 'absolute', alignItems: 'center' },
  titleButton: { maxWidth: '100%', height: 44, flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 10 },
  title: { flexShrink: 1, fontSize: 16, fontWeight: '600' },
  search: { paddingBottom: 8 },
  state: { paddingVertical: 28 },
  quiet: { fontSize: 14, textAlign: 'center' },
  more: { minHeight: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  entry: { minHeight: 52, justifyContent: 'center', gap: 2, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 18 },
  question: { fontSize: 16, lineHeight: 23 },
  current: { fontWeight: '600' },
  answer: { fontSize: 13, lineHeight: 18 },
  trace: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 48, marginTop: 4, borderRadius: 24 },
  traceText: { fontSize: 15, fontWeight: '500' },
})
