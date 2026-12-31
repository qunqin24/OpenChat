import { isOpenChatError, type LibraryFile } from '@openchat/api-client'
import { useQueryClient } from '@tanstack/react-query'
import * as Haptics from 'expo-haptics'
import { FileText, FolderOpen, LayoutGrid, List, MessageSquare, MoreHorizontal, Share2, Trash2 } from 'lucide-react-native'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, Alert, FlatList, Image, Pressable, RefreshControl, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { formatSize } from '@openchat/chat-core/attachments'
import { libraryFilters, withoutFile, type LibraryFilter, type LibraryPages } from '@openchat/chat-core/library'
import { queryKeys } from '@openchat/chat-core/query-keys'
import { displayTitle } from '@openchat/chat-core/titles'

import { Button } from '@/components/Button'
import { Chips } from '@/components/Chips'
import { FileScreen } from '@/components/chat/FileScreen'
import { useViewer } from '@/components/chat/genui/pictures'
import { ContextMenu, type ContextMenuAt } from '@/components/ContextMenu'
import { HEADER, HeaderIcon, PageHeader, PageTitle, useTitlePassed } from '@/components/Header'
import { SearchField } from '@/components/SearchField'
import { EmptyState, Help } from '@/components/settings/parts'
import { shareFile, useDebounced, useDeleteFile, useLibraryFiles, useLibraryView } from '@/hooks/library'
import { useMyStorage } from '@/hooks/my-data'
import { showChat } from '@/lib/show-chat'
import { toast } from '@/lib/toast'
import { onServer } from '@/lib/upload'
import { useColors } from '@/theme'

const EDGE = 20
const GAP = 8
const COLUMNS = 3

/**
 * The library (the web's LibraryPage): every file the person sent, newest
 * first, as a grid or a list. A tap opens a file - pictures in the viewer,
 * others on the file page - and a long press offers its conversation, sharing
 * and deleting.
 */
export default function LibraryScreen() {
  const { t, i18n } = useTranslation()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { width } = useWindowDimensions()
  const { passed, onScroll } = useTitlePassed()
  const queryClient = useQueryClient()
  const [typed, setTyped] = useState('')
  const search = useDebounced(typed.trim(), 250)
  const [filter, setFilter] = useState<LibraryFilter>('all')
  const { view, setView } = useLibraryView()
  const files = useLibraryFiles(search, filter)
  const storage = useMyStorage()
  const remove = useDeleteFile()
  const { viewer, showAll } = useViewer()
  const [reading, setReading] = useState<LibraryFile | null>(null)
  const [menu, setMenu] = useState<ContextMenuAt | null>(null)
  const [pulled, setPulled] = useState(false)

  const items = useMemo(() => files.data?.pages.flatMap((page) => page.items) ?? [], [files.data])
  const filtered = search !== '' || filter !== 'all'
  const grid = view === 'grid'
  const tile = Math.floor((width - 2 * EDGE - (COLUMNS - 1) * GAP) / COLUMNS)
  const date = useMemo(() => new Intl.DateTimeFormat(i18n.language, { year: 'numeric', month: 'short', day: 'numeric' }), [i18n.language])

  const share = (file: LibraryFile) => void shareFile(file).catch(() => toast.error(t('library.download-failed')))

  // A picture opens among the list's others, to swipe between; any other file on its own page.
  const open = (file: LibraryFile) => {
    if (!file.contentType.startsWith('image/')) return setReading(file)
    const pictures = items.filter((each) => each.contentType.startsWith('image/'))
    showAll(
      pictures.map((each) => ({ uri: onServer(each.url), title: each.filename, fileId: each.id })),
      pictures.findIndex((each) => each.id === file.id),
    )
  }

  const confirmDelete = (file: LibraryFile) =>
    Alert.alert(t('library.delete-title'), t('library.delete-description', { name: file.filename }), [
      { text: t('chat.conversation.cancel'), style: 'cancel' },
      {
        text: t('chat.delete'),
        style: 'destructive',
        onPress: () =>
          remove.mutate(file, {
            onSuccess: () => toast.info(t('library.deleted', { name: file.filename })),
            onError: (error) => {
              // Already gone (its conversation was deleted, another device) is what was asked for.
              if (isOpenChatError(error) && error.status === 404) {
                queryClient.setQueriesData<LibraryPages>({ queryKey: queryKeys.library.all }, (held) => withoutFile(held, file.id))
              } else toast.error(t('library.delete-failed'))
            },
          }),
      },
    ])

  const openMenu = (file: LibraryFile, x: number, y: number) =>
    setMenu({
      x,
      y,
      items: [
        { key: 'chat', label: t('mobile.library.open-chat'), icon: MessageSquare, onPress: () => showChat(file.conversationId) },
        { key: 'share', label: t('mobile.library.share'), icon: Share2, onPress: () => share(file) },
        { key: 'delete', label: t('chat.delete'), icon: Trash2, danger: true, onPress: () => confirmDelete(file) },
      ],
    })

  const held = (file: LibraryFile) => (event: { nativeEvent: { pageX: number; pageY: number } }) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
    openMenu(file, event.nativeEvent.pageX, event.nativeEvent.pageY)
  }

  const header = (
    <View style={styles.head}>
      <PageTitle>{t('library.title')}</PageTitle>
      {storage.data ? (
        <Help>{t('settings.data.storage-used', { used: formatSize(storage.data.usedBytes), quota: formatSize(storage.data.quotaBytes) })}</Help>
      ) : null}
      <SearchField value={typed} onChange={setTyped} placeholder={t('library.search')} maxLength={200} />
      <Chips
        label={t('library.filter')}
        items={libraryFilters.map((value) => ({ key: value, label: t(`library.type.${value}`) }))}
        value={filter}
        onChange={setFilter}
      />
    </View>
  )

  return (
    <View style={[styles.page, { backgroundColor: colors.bg }]}>
      <FlatList
        // The columns cannot change under a list that is up.
        key={view}
        data={items}
        numColumns={grid ? COLUMNS : 1}
        keyExtractor={(file) => file.id}
        columnWrapperStyle={grid ? styles.columns : undefined}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        onScroll={onScroll}
        scrollEventThrottle={32}
        contentContainerStyle={{ paddingTop: insets.top + HEADER + 14, paddingBottom: insets.bottom + 24 }}
        ListHeaderComponent={header}
        refreshControl={
          <RefreshControl
            refreshing={pulled}
            progressViewOffset={insets.top + HEADER}
            tintColor={colors.text3}
            colors={[colors.text]}
            progressBackgroundColor={colors.card}
            onRefresh={() => {
              setPulled(true)
              void Promise.all([files.refetch(), storage.refetch()]).finally(() => setPulled(false))
            }}
          />
        }
        renderItem={({ item }) =>
          grid ? (
            <Pressable
              onPress={() => open(item)}
              onLongPress={held(item)}
              accessibilityRole="button"
              accessibilityLabel={t('chat.file.open', { name: item.filename })}
              style={({ pressed }) => [styles.tile, { width: tile, height: tile, backgroundColor: colors.bubble }, pressed && styles.pressed]}
            >
              <Thumb file={item} large />
            </Pressable>
          ) : (
            <Pressable
              onPress={() => open(item)}
              onLongPress={held(item)}
              accessibilityRole="button"
              accessibilityLabel={t('chat.file.open', { name: item.filename })}
              style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.press }]}
            >
              <View style={[styles.rowThumb, { backgroundColor: colors.bubble }]}>
                <Thumb file={item} />
              </View>
              <View style={styles.rowText}>
                <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>
                  {item.filename}
                </Text>
                <Text style={[styles.meta, { color: colors.text3 }]} numberOfLines={1}>
                  {formatSize(item.size)} · {date.format(new Date(item.createdAt))} · {displayTitle(item.conversationTitle, t)}
                </Text>
              </View>
              <Pressable
                style={styles.more}
                onPress={(event) => openMenu(item, event.nativeEvent.pageX, event.nativeEvent.pageY)}
                accessibilityRole="button"
                accessibilityLabel={t('library.actions', { name: item.filename })}
              >
                <MoreHorizontal size={20} color={colors.text2} />
              </Pressable>
            </Pressable>
          )
        }
        ListEmptyComponent={
          files.isPending ? (
            <ActivityIndicator color={colors.text3} style={styles.spinner} accessibilityLabel={t('state.loading')} />
          ) : files.isError ? (
            <View style={styles.state}>
              <Button kind="secondary" label={t('library.retry')} onPress={() => void files.refetch()} />
            </View>
          ) : filtered ? (
            <Text style={[styles.none, { color: colors.text2 }]}>{t('library.no-match')}</Text>
          ) : (
            <EmptyState icon={<FolderOpen size={26} color={colors.text2} />} text={`${t('library.empty')}\n${t('library.empty-hint')}`} />
          )
        }
        ListFooterComponent={
          files.isFetchingNextPage ? (
            <ActivityIndicator color={colors.text3} style={styles.spinner} />
          ) : files.hasNextPage ? (
            <View style={styles.state}>
              <Button
                kind="secondary"
                label={files.isFetchNextPageError ? t('library.retry') : t('library.load-more')}
                onPress={() => void files.fetchNextPage()}
              />
            </View>
          ) : undefined
        }
        onEndReached={() => {
          if (files.hasNextPage && !files.isFetchingNextPage && !files.isFetchNextPageError) void files.fetchNextPage()
        }}
        onEndReachedThreshold={0.4}
      />
      <PageHeader
        title={t('library.title')}
        passed={passed}
        right={
          <HeaderIcon onPress={() => setView(grid ? 'list' : 'grid')} label={t(grid ? 'library.view.list' : 'library.view.grid')}>
            {grid ? <List size={22} color={colors.text} /> : <LayoutGrid size={22} color={colors.text} />}
          </HeaderIcon>
        }
      />
      <ContextMenu menu={menu} onClose={() => setMenu(null)} />
      {reading ? (
        <FileScreen
          file={reading}
          onClose={() => setReading(null)}
          actions={
            <HeaderIcon
              label={t('mobile.library.open-chat')}
              onPress={() => {
                setReading(null)
                showChat(reading.conversationId)
              }}
            >
              <MessageSquare size={21} color={colors.text} />
            </HeaderIcon>
          }
        />
      ) : null}
      {viewer}
    </View>
  )
}

/** An image's thumbnail; else the file icon, with the name in the grid - also for an image whose link has expired. */
function Thumb({ file, large }: { file: LibraryFile; large?: boolean }) {
  const colors = useColors()
  const [broken, setBroken] = useState<string>()
  if (file.contentType.startsWith('image/') && broken !== file.url) {
    return <Image source={{ uri: onServer(file.url) }} style={StyleSheet.absoluteFill} onError={() => setBroken(file.url)} accessibilityIgnoresInvertColors />
  }
  return (
    <View style={styles.icon}>
      <FileText size={large ? 28 : 20} color={colors.text2} />
      {large ? (
        <Text style={[styles.tileName, { color: colors.text2 }]} numberOfLines={2}>
          {file.filename}
        </Text>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  head: { paddingHorizontal: EDGE, gap: 12, paddingBottom: 14 },
  columns: { gap: GAP, paddingHorizontal: EDGE, marginBottom: GAP },
  tile: { borderRadius: 14, overflow: 'hidden' },
  pressed: { opacity: 0.7 },
  icon: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 8 },
  tileName: { fontSize: 12, lineHeight: 16, textAlign: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 64, paddingLeft: EDGE, paddingRight: 8, paddingVertical: 8 },
  rowThumb: { width: 48, height: 48, borderRadius: 10, overflow: 'hidden' },
  rowText: { flex: 1, gap: 2 },
  name: { fontSize: 15, lineHeight: 22 },
  meta: { fontSize: 12, lineHeight: 18 },
  more: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  spinner: { marginVertical: 24 },
  state: { paddingHorizontal: EDGE, paddingTop: 16 },
  none: { fontSize: 14, textAlign: 'center', marginTop: 32, paddingHorizontal: EDGE },
})
