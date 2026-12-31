import type { Conversation } from '@openchat/api-client'
import * as Haptics from 'expo-haptics'
import { AlarmClock, LibraryBig, PencilLine, Pin, PinOff, Puzzle, Search, Sparkles, SquarePen, Trash2, X, type LucideIcon } from 'lucide-react-native'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, Pressable, SectionList, StyleSheet, Text, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { groupConversations } from '@openchat/chat-core/grouping'
import { displayTitle } from '@openchat/chat-core/titles'

import { Button } from '@/components/Button'
import { ContextMenu, type ContextMenuAt } from '@/components/ContextMenu'
import { EdgeVeil } from '@/components/EdgeVeil'
import { HEADER, HeaderIcon } from '@/components/Header'
import { Press } from '@/components/Press'
import { Sheet } from '@/components/Sheet'
import { UserAvatar } from '@/components/UserAvatar'
import {
  useConversations,
  useConversationSearch,
  useDeleteConversation,
  usePinnedConversations,
  useRunningConversations,
  useUpdateConversation,
} from '@/hooks/conversations'
import { useChatFeatures } from '@/hooks/models'
import { useTasks } from '@/hooks/tasks'
import { useGenerateTitle } from '@/hooks/title'
import { useUser } from '@/lib/session'
import { toast } from '@/lib/toast'
import { TextInput } from '@/components/TextInput'
import { useColors } from '@/theme'
import { Pulse } from './Pulse'

interface Props {
  /** The conversation on screen, marked in the list. */
  current?: string
  onOpen: (conversationId: string) => void
  onNewChat: () => void
  onLibrary: () => void
  onPlugins: () => void
  /** The scheduled tasks screen; absent where an administrator has them off. */
  onTasks: () => void
  onSettings: () => void
}

/**
 * The conversation list in the drawer (the web's Sidebar): who is signed in at
 * the top (the way to settings) beside a new chat; the library, the scheduled
 * tasks and how many are on, and the plugins, then the conversations - pinned first, then by when; and at the
 * foot, where the thumb is, a search over titles and what was said. A long press opens a
 * menu at the finger: pin, rename, delete. The rename sheet also has a title
 * made from what was said.
 */
export function ConversationDrawer({ current, onOpen, onNewChat, onLibrary, onPlugins, onTasks, onSettings }: Props) {
  const { t, i18n } = useTranslation()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const user = useUser()
  const [term, setTerm] = useState('')
  /** What can be done with the conversation held, at the finger. */
  const [menu, setMenu] = useState<(ContextMenuAt & { of: string }) | null>(null)
  const [renaming, setRenaming] = useState<{ conversation: Conversation; title: string } | null>(null)
  const topHeight = insets.top + HEADER
  const bottomHeight = SEARCH + insets.bottom + 12

  const list = useConversations()
  const pinned = usePinnedConversations()
  const search = useConversationSearch(term.trim())
  const running = useRunningConversations()
  const update = useUpdateConversation()
  const remove = useDeleteConversation()
  const smartTitle = useGenerateTitle()
  const features = useChatFeatures()
  const tasksOn = features.data?.scheduledTasks !== false
  const tasks = useTasks(features.data !== undefined && tasksOn)
  const activeTasks = tasks.data?.items.filter((task) => task.status === 'active').length ?? 0

  const sections = useMemo(() => {
    if (term.trim()) {
      const found = search.data?.pages.flatMap((page) => page.items) ?? []
      return found.length ? [{ key: 'search', title: '', data: found }] : []
    }
    const pinnedItems = pinned.data ?? []
    const pinnedIds = new Set(pinnedItems.map((c) => c.id))
    const history = (list.data?.pages.flatMap((page) => page.items) ?? []).filter((c) => !pinnedIds.has(c.id))
    const groups = groupConversations(history, t, i18n.language).map((g) => ({ key: g.key, title: g.label, data: g.items }))
    return pinnedItems.length ? [{ key: 'pinned', title: t('chat.group.pinned'), data: pinnedItems }, ...groups] : groups
  }, [term, search.data, pinned.data, list.data, t, i18n.language])

  const confirmDelete = (conversation: Conversation) => {
    Alert.alert(
      t('chat.conversation.remove-title'),
      t('chat.conversation.remove-description', { title: displayTitle(conversation.title, t) }),
      [
        { text: t('chat.conversation.cancel'), style: 'cancel' },
        {
          text: t('chat.delete'),
          style: 'destructive',
          onPress: () =>
            remove.mutate(conversation.id, {
              onSuccess: () => {
                if (conversation.id === current) onNewChat()
              },
              onError: () => toast.error(t('chat.conversation.remove-failed')),
            }),
        },
      ],
    )
  }

  /** The conversation being named right now. */
  const naming = smartTitle.isPending ? smartTitle.variables : undefined
  const makeTitle = (conversationId: string) =>
    smartTitle.mutate(conversationId, {
      // Into the field if its sheet is still up; it is saved already either way.
      onSuccess: (next) =>
        setRenaming((held) => (held?.conversation.id === next.id ? { conversation: next, title: next.title ?? '' } : held)),
      onError: () => toast.error(t('chat.smart-title-failed')),
    })

  const openMenu = (conversation: Conversation, x: number, y: number) =>
    setMenu({
      of: conversation.id,
      x,
      y,
      items: [
        {
          key: 'pin',
          label: conversation.pinnedAt ? t('chat.unpin') : t('chat.pin'),
          icon: conversation.pinnedAt ? PinOff : Pin,
          onPress: () =>
            update.mutate(
              { conversationId: conversation.id, pinned: !conversation.pinnedAt },
              { onError: () => toast.error(conversation.pinnedAt ? t('chat.unpin-failed') : t('chat.pin-failed')) },
            ),
        },
        { key: 'rename', label: t('chat.rename'), icon: PencilLine, onPress: () => {
          if (!smartTitle.isPending) smartTitle.reset()
          setRenaming({ conversation, title: conversation.title ?? '' })
        } },
        { key: 'delete', label: t('chat.delete'), icon: Trash2, danger: true, onPress: () => confirmDelete(conversation) },
      ],
    })

  return (
    // The search is at the foot: the drawer rises with the keyboard so it stays in sight.
    <KeyboardAvoidingView behavior="padding" style={[styles.drawer, { backgroundColor: colors.drawer }]}>
      {/* Inside the keyboard's padding: the foot, placed absolutely, would otherwise sit under the keyboard. */}
      <View style={styles.drawer}>
      {/* Who is signed in (the way to settings), and a new chat. It floats over the list, which goes out of
          sight under it as the transcript does under the chat's header. */}
      <View style={[styles.top, { paddingTop: insets.top }]}>
        <EdgeVeil edge="top" solid={insets.top + 34} fade={36} color={colors.drawer} />
        <Press onPress={onSettings} scale={0.98} accessibilityRole="button" accessibilityLabel={t('settings.title')} style={styles.who}>
          {user ? <UserAvatar id={user.id} name={user.name} email={user.email} src={user.avatarUrl} size={34} /> : null}
          <Text style={[styles.user, { color: colors.text }]} numberOfLines={1}>
            {user?.name}
          </Text>
        </Press>
        <HeaderIcon onPress={onNewChat} label={t('chat.search.new-chat')}>
          <SquarePen size={22} color={colors.text} />
        </HeaderIcon>
      </View>

      <SectionList
        sections={sections}
        keyExtractor={(item) => item.id}
        stickySectionHeadersEnabled={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingTop: topHeight + 6, paddingBottom: bottomHeight + 24 }}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={
          term ? undefined : (
            <View>
              <NavRow icon={LibraryBig} label={t('library.title')} onPress={onLibrary} />
              {tasksOn ? <NavRow icon={AlarmClock} label={t('tasks.title')} count={activeTasks} onPress={onTasks} /> : null}
              <NavRow icon={Puzzle} label={t('plugins.title')} onPress={onPlugins} />
            </View>
          )
        }
        renderSectionHeader={({ section }) =>
          section.title ? <Text style={[styles.section, { color: colors.text3 }]}>{section.title}</Text> : null
        }
        renderItem={({ item }) => {
          const selected = item.id === current
          return (
            <Pressable
              onPress={() => onOpen(item.id)}
              onLongPress={({ nativeEvent }) => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
                openMenu(item, nativeEvent.pageX, nativeEvent.pageY)
              }}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              // The one on screen is lit like the page beside it, not shaded.
              style={({ pressed }) => [
                styles.row,
                selected ? { backgroundColor: colors.card, boxShadow: `0 0 0 0.5px ${colors.line}, 0 1px 2px rgba(0,0,0,0.04)` } : (pressed || menu?.of === item.id) && { backgroundColor: colors.press },
              ]}
            >
              <Text style={[styles.rowTitle, { color: colors.text }]} numberOfLines={1}>
                {naming === item.id ? t('chat.smart-title-pending') : displayTitle(item.title, t)}
              </Text>
              {running.has(item.id) ? <Pulse size={6} /> : item.pinnedAt && term ? <Pin size={13} color={colors.text3} /> : null}
            </Pressable>
          )
        }}
        ListEmptyComponent={
          list.isPending ? undefined : (
            <Text style={[styles.empty, { color: colors.text3 }]}>{term ? t('chat.sidebar.search-empty') : t('chat.conversation.empty')}</Text>
          )
        }
        onEndReached={() => {
          const query = term.trim() ? search : list
          if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage()
        }}
        onEndReachedThreshold={0.4}
      />

      {/* Search where the thumb is. */}
      <View style={[styles.bottom, { paddingBottom: insets.bottom + 12 }]} pointerEvents="box-none">
        <EdgeVeil edge="bottom" solid={bottomHeight - 24} fade={52} color={colors.drawer} />
        <View style={[styles.search, { backgroundColor: colors.card, boxShadow: colors.raised }]}>
          <Search size={18} color={colors.text3} />
          <TextInput
            style={[styles.searchInput, { color: colors.text }]}
            placeholder={t('chat.sidebar.search')}
            placeholderTextColor={colors.text3}
            value={term}
            onChangeText={setTerm}
            returnKeyType="search"
          />
          {term ? (
            <Pressable hitSlop={12} onPress={() => setTerm('')} accessibilityRole="button" accessibilityLabel={t('chat.search.clear')}>
              <X size={16} color={colors.text3} />
            </Pressable>
          ) : null}
        </View>
      </View>
      </View>

      <ContextMenu menu={menu} onClose={() => setMenu(null)} />

      <Sheet open={renaming !== null} onClose={() => setRenaming(null)} title={t('chat.rename')}>
        {renaming ? (
          <View style={styles.rename}>
            <TextInput
              style={[styles.renameInput, { color: colors.text, backgroundColor: colors.field }]}
              value={renaming.title}
              editable={naming !== renaming.conversation.id}
              onChangeText={(title) => setRenaming({ ...renaming, title })}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={() => {
                const title = renaming.title.trim()
                if (title) update.mutate({ conversationId: renaming.conversation.id, title })
                setRenaming(null)
              }}
            />
            <Button
              kind="secondary"
              label={naming === renaming.conversation.id ? t('chat.smart-title-pending') : t('chat.smart-title')}
              icon={<Sparkles size={17} color={colors.text} />}
              busy={naming === renaming.conversation.id}
              disabled={smartTitle.isPending}
              onPress={() => makeTitle(renaming.conversation.id)}
            />
            {/* Said here too: the toast is under the sheet. */}
            {smartTitle.isError && smartTitle.variables === renaming.conversation.id ? (
              <Text style={[styles.failed, { color: colors.errInk }]} accessibilityLiveRegion="polite">
                {t('chat.smart-title-failed')}
              </Text>
            ) : null}
          </View>
        ) : null}
      </Sheet>
    </KeyboardAvoidingView>
  )
}

/** A way to a page of its own, above the conversations. */
function NavRow({ icon: Icon, label, count, onPress }: { icon: LucideIcon; label: string; count?: number; onPress: () => void }) {
  const colors = useColors()
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.press }]}>
      <Icon size={21} color={colors.text} />
      <Text style={[styles.rowTitle, { color: colors.text }]}>{label}</Text>
      {count ? <Text style={[styles.count, { color: colors.text3 }]}>{count}</Text> : null}
    </Pressable>
  )
}

/** The search field's height. */
const SEARCH = 48

const styles = StyleSheet.create({
  drawer: { flex: 1 },
  top: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 1, flexDirection: 'row', alignItems: 'center', paddingLeft: 20, paddingRight: 8, paddingBottom: HEADER - 44 },
  who: { flex: 1, height: 44, flexDirection: 'row', alignItems: 'center', gap: 11 },
  user: { flexShrink: 1, fontSize: 17, fontWeight: '600' },
  section: { fontSize: 12, lineHeight: 18, fontWeight: '500', paddingHorizontal: 20, paddingTop: 20, paddingBottom: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 11, minHeight: 44, marginHorizontal: 10, paddingHorizontal: 10, borderRadius: 14 },
  rowTitle: { flex: 1, fontSize: 15, lineHeight: 22 },
  count: { fontSize: 13 },
  empty: { fontSize: 14, textAlign: 'center', marginTop: 32 },
  bottom: { position: 'absolute', bottom: 0, left: 0, right: 0, zIndex: 1, paddingHorizontal: 14 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 10, height: SEARCH, borderRadius: SEARCH / 2, paddingHorizontal: 16 },
  searchInput: { flex: 1, height: SEARCH, fontSize: 16, paddingVertical: 0 },
  rename: { paddingHorizontal: 12, paddingBottom: 12, gap: 10 },
  failed: { fontSize: 13, lineHeight: 19, textAlign: 'center' },
  renameInput: { height: 46, borderRadius: 23, paddingHorizontal: 16, fontSize: 16 },
})
