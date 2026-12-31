import { useQuery } from '@tanstack/react-query'
import * as Clipboard from 'expo-clipboard'
import { getContentUriAsync, readAsStringAsync } from 'expo-file-system/legacy'
import { startActivityAsync } from 'expo-intent-launcher'
import * as Sharing from 'expo-sharing'
import { Check, Copy, ExternalLink, FileQuestion, FileWarning, Lock, Share2, X, type LucideIcon } from 'lucide-react-native'
import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, FlatList, Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { formatSize, TEXT_TYPE } from '@openchat/chat-core/attachments'
import { fileKind, fileLook, looksLikeCode } from '@openchat/chat-core/file-look'
import { delimiterOf, parseDelimited, parseWorkbook } from '@openchat/chat-core/workbook'

import { Button } from '@/components/Button'
import { HeaderIcon } from '@/components/Header'
import { Toaster } from '@/components/Toaster'
import { api, unwrap } from '@/lib/api'
import { chunkText, PREVIEW_LIMIT, previewKind } from '@/lib/file-preview'
import { localFile, type ServerFile } from '@/lib/local-file'
import { toast } from '@/lib/toast'
import { useColors } from '@/theme'
import { FileWebView, type FileViewFailure } from './FileWebView'
import { Markdown } from './Markdown'
import { SheetGrid } from './SheetGrid'

export type { ServerFile } from '@/lib/local-file'

/**
 * A file, full screen (the web's FilePanel): its name, kind and size over what
 * it looks like - PDF and Word as laid out, a table as a grid, Markdown drawn,
 * other text as it is, a picture whole - with the words the server reads out of
 * a document a tab away, and copy, "open with" and share above.
 *
 * Mount it to open it: `{file && <FileScreen file={file} onClose={...} />}`.
 * `file` takes a message's Attachment or a LibraryFile as they are. `actions`
 * adds header buttons of the caller's own (HeaderIcon), before the screen's.
 * It is a Modal of its own; opened over another Modal it stands on top of it.
 */
export function FileScreen({ file, onClose, actions }: { file: ServerFile; onClose: () => void; actions?: ReactNode }) {
  return (
    <Modal visible animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      {/* Keyed: another file starts afresh. */}
      <Body key={file.id} file={file} onClose={onClose} actions={actions} />
      <Toaster />
    </Modal>
  )
}

function Body({ file, onClose, actions }: { file: ServerFile; onClose: () => void; actions?: ReactNode }) {
  const { t } = useTranslation()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const kind = previewKind(file.contentType, file.filename)
  const large = file.size > PREVIEW_LIMIT
  const [tab, setTab] = useState<'preview' | 'text'>('preview')
  const [failure, setFailure] = useState<FileViewFailure | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)

  const isText = file.contentType === TEXT_TYPE
  const hasWords = isText || kind === 'pdf' || kind === 'word' || kind === 'sheet'
  const tabbed = !large && (kind === 'pdf' || kind === 'word' || kind === 'markdown')

  // An Excel file's grid is drawn from the server's words: its bytes are not needed to look.
  const needsBytes = !large && (kind === 'pdf' || kind === 'word' || kind === 'image' || (isText && kind !== 'none'))
  const local = useQuery({
    queryKey: ['file-local', file.id],
    queryFn: () => localFile(file),
    enabled: needsBytes,
    // Asked again each time: the cache directory may have been cleared.
    gcTime: 0,
    retry: false,
  })

  const readWords = async (signal?: AbortSignal): Promise<string> => {
    // A text file is its own words; a Word, Excel or PDF file's words are read by the server.
    if (isText) return readAsStringAsync(await localFile(file))
    return unwrap(await api.GET('/files/{fileId}/text', { params: { path: { fileId: file.id } }, parseAs: 'text', signal })) as string
  }
  const wantsWords = !large && kind !== 'image' && kind !== 'none' && (isText || kind === 'sheet' || tab === 'text')
  const words = useQuery({
    queryKey: ['file-text', file.id],
    queryFn: ({ signal }) => readWords(signal),
    enabled: wantsWords,
    staleTime: Infinity,
    gcTime: 60_000,
    retry: false,
  })

  const sheets = useMemo(() => {
    if (kind !== 'sheet' || words.data === undefined) return null
    const separator = isText ? delimiterOf(file.filename) : null
    return separator ? [parseDelimited(words.data, file.filename, separator)] : parseWorkbook(words.data)
  }, [kind, words.data, isText, file.filename])

  const copy = async () => {
    try {
      await Clipboard.setStringAsync(words.data ?? (await readWords()))
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      // Android refuses a clipboard of more than about a megabyte.
      toast.error(t('mobile.file.copy-failed'))
    }
  }
  const hand = async (how: 'share' | 'open') => {
    setBusy(true)
    let uri: string
    try {
      uri = await localFile(file)
    } catch {
      setBusy(false)
      return toast.error(t('mobile.file.fetch-failed'))
    }
    try {
      if (how === 'share') await Sharing.shareAsync(uri, { mimeType: file.contentType, dialogTitle: file.filename })
      else {
        const data = uri.startsWith('content:') ? uri : await getContentUriAsync(uri)
        // FLAG_GRANT_READ_URI_PERMISSION: the app chosen may read this one file.
        await startActivityAsync('android.intent.action.VIEW', { data, type: file.contentType, flags: 1 })
      }
    } catch {
      toast.error(t('mobile.file.no-app'))
    } finally {
      setBusy(false)
    }
  }

  const retry = () => {
    setFailure(null)
    setAttempt((n) => n + 1)
    if (local.isError) void local.refetch()
    if (words.isError) void words.refetch()
  }
  const elsewhere = <Button kind="secondary" label={t('mobile.file.open-with')} onPress={() => void hand('open')} busy={busy} />
  const failed = (query: { isError: boolean }) =>
    query.isError ? (
      <State icon={FileWarning} text={t('mobile.file.fetch-failed')}>
        <Button label={t('mobile.retry')} onPress={retry} />
      </State>
    ) : (
      <Loading />
    )

  const body = () => {
    if (large) return <State icon={FileWarning} text={t('mobile.file.too-large')}>{elsewhere}</State>
    if (kind === 'none') return <State icon={FileQuestion} text={t('mobile.file.unsupported')}>{elsewhere}</State>
    if (tab === 'text' && tabbed) return words.data === undefined ? failed(words) : <Words text={words.data} mono={false} />
    if (kind === 'sheet') return sheets ? <SheetGrid sheets={sheets} /> : failed(words)
    if (kind === 'markdown' || kind === 'text') {
      if (words.data === undefined) return failed(words)
      if (kind === 'text') return <Words text={words.data} mono={looksLikeCode(fileLook(file.filename, file.contentType))} />
      return (
        <ScrollView contentContainerStyle={[styles.read, { paddingBottom: insets.bottom + 20 }]}>
          <Markdown text={words.data} />
        </ScrollView>
      )
    }
    if (failure) {
      return (
        <State icon={failure === 'locked' ? Lock : FileWarning} text={t(failure === 'locked' ? 'mobile.file.locked' : failure === 'unavailable' ? 'mobile.file.unsupported' : 'mobile.file.draw-failed')}>
          {failure === 'failed' ? <Button label={t('mobile.retry')} onPress={retry} /> : null}
          {elsewhere}
        </State>
      )
    }
    if (!local.data) return failed(local)
    if (kind === 'image') return <Image source={{ uri: local.data }} style={styles.fill} resizeMode="contain" accessibilityLabel={file.filename} />
    return <FileWebView key={attempt} uri={local.data} kind={kind === 'pdf' ? 'pdf' : 'word'} onFail={setFailure} />
  }

  return (
    <View style={[styles.fill, { backgroundColor: colors.bg, paddingTop: insets.top }]}>
      <View style={styles.bar}>
        <HeaderIcon onPress={onClose} label={t('chat.file.close-panel')}>
          <X size={22} color={colors.text} />
        </HeaderIcon>
        <View style={styles.title}>
          <Text style={[styles.name, { color: colors.text }]} numberOfLines={1} ellipsizeMode="middle" accessibilityRole="header">
            {file.filename}
          </Text>
          <Text style={[styles.meta, { color: colors.text3 }]} numberOfLines={1}>
            {t(`chat.file.kind.${fileKind(file.filename, file.contentType)}`)} · {formatSize(file.size)}
          </Text>
        </View>
        {actions}
        {hasWords && !large ? (
          <HeaderIcon onPress={() => void copy()} label={copied ? t('chat.file.copied') : t('chat.file.copy-text')}>
            {copied ? <Check size={20} color={colors.text} /> : <Copy size={20} color={colors.text} />}
          </HeaderIcon>
        ) : null}
        <HeaderIcon onPress={() => void hand('open')} label={t('mobile.file.open-with')} disabled={busy}>
          <ExternalLink size={20} color={colors.text} />
        </HeaderIcon>
        <HeaderIcon onPress={() => void hand('share')} label={t('mobile.file.share')} disabled={busy}>
          <Share2 size={20} color={colors.text} />
        </HeaderIcon>
      </View>
      {tabbed ? (
        <View style={[styles.tabs, { backgroundColor: colors.field }]} accessibilityRole="tablist">
          {(['preview', 'text'] as const).map((each) => (
            <Pressable
              key={each}
              onPress={() => setTab(each)}
              accessibilityRole="tab"
              accessibilityState={{ selected: tab === each }}
              style={[styles.tab, tab === each && { backgroundColor: colors.card }]}
            >
              <Text style={[styles.tabText, { color: tab === each ? colors.text : colors.text2 }]}>{t(`mobile.file.${each}`)}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <View style={styles.fill}>{body()}</View>
    </View>
  )
}

/** Long text, drawn a piece at a time as it is scrolled to. */
function Words({ text, mono }: { text: string; mono: boolean }) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const chunks = useMemo(() => chunkText(text), [text])
  return (
    <FlatList
      data={chunks}
      keyExtractor={(_, i) => String(i)}
      contentContainerStyle={[styles.words, { paddingBottom: insets.bottom + 20 }]}
      renderItem={({ item }) => (
        <Text style={[mono ? styles.code : styles.plain, { color: colors.text }]} selectable>
          {item}
        </Text>
      )}
    />
  )
}

function Loading() {
  const { t } = useTranslation()
  const colors = useColors()
  return (
    <View style={styles.state}>
      <ActivityIndicator color={colors.text3} />
      <Text style={[styles.meta, { color: colors.text3 }]}>{t('chat.file.loading')}</Text>
    </View>
  )
}

function State({ icon: Icon, text, children }: { icon: LucideIcon; text: string; children?: ReactNode }) {
  const colors = useColors()
  return (
    <View style={styles.state}>
      <Icon size={32} color={colors.text3} />
      <Text style={[styles.message, { color: colors.text2 }]}>{text}</Text>
      <View style={styles.buttons}>{children}</View>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  bar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 4 },
  title: { flex: 1, paddingHorizontal: 4 },
  name: { fontSize: 15, fontWeight: '600' },
  meta: { fontSize: 12 },
  tabs: { flexDirection: 'row', alignSelf: 'center', padding: 3, borderRadius: 999, marginBottom: 8 },
  tab: { minWidth: 96, minHeight: 38, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, borderRadius: 999 },
  tabText: { fontSize: 14, fontWeight: '500' },
  read: { padding: 20 },
  words: { padding: 20 },
  plain: { fontSize: 15, lineHeight: 23 },
  code: { fontFamily: 'monospace', fontSize: 13, lineHeight: 20 },
  state: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, padding: 32 },
  message: { fontSize: 15, lineHeight: 22, textAlign: 'center' },
  buttons: { alignSelf: 'stretch', gap: 10 },
})
