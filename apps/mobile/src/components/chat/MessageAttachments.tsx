import type { Attachment, ConversationReference, RemovedAttachment } from '@openchat/api-client'
import { router } from 'expo-router'
import { FileText, FileX, MessagesSquare } from 'lucide-react-native'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Image, Pressable, StyleSheet, Text, View } from 'react-native'

import { formatSize } from '@openchat/chat-core/attachments'
import { fileKind } from '@openchat/chat-core/file-look'
import { displayTitle } from '@openchat/chat-core/titles'

import { onServer } from '@/lib/upload'
import { useColors } from '@/theme'
import { FileScreen } from './FileScreen'
import { useViewer } from './genui/pictures'

/**
 * What a message carried, under its bubble (the web's MessageAttachments):
 * pictures as thumbnails that open full screen, the message's together; other
 * files as chips that open the file page (FileScreen); files deleted since as
 * a muted chip; and the conversations it refers to, each a way to that
 * conversation. Links are signed and expire, so a picture that no longer loads
 * becomes its chip.
 */
export function MessageAttachments({
  items,
  removed = [],
  references = [],
}: {
  items: Attachment[]
  removed?: RemovedAttachment[]
  references?: ConversationReference[]
}) {
  const { t } = useTranslation()
  const colors = useColors()
  const { viewer, showAll } = useViewer()
  const [opening, setOpening] = useState<Attachment | null>(null)
  const [broken, setBroken] = useState<string[]>([])
  if (items.length === 0 && removed.length === 0 && references.length === 0) return null
  const drawn = (item: Attachment) => item.contentType.startsWith('image/') && Boolean(item.url) && !broken.includes(item.id)
  const pictures = items.filter(drawn)

  return (
    <View style={styles.files}>
      {/* Pictures first: a chip beside one would stand as tall. */}
      {[...pictures, ...items.filter((item) => !drawn(item))].map((item) =>
        drawn(item) ? (
          <Pressable
            key={item.id}
            onPress={() =>
              showAll(
                pictures.map((each) => {
                  const uri = source(each.url)
                  // A file of the person's is shared as it was made; one still on its way has no id to fetch by.
                  return { uri, title: each.filename, fileId: /^(file|content):/i.test(uri) ? undefined : each.id }
                }),
                pictures.indexOf(item),
              )
            }
            accessibilityLabel={t('chat.file.open', { name: item.filename })}
            style={[styles.picture, { backgroundColor: colors.bubble }]}
          >
            <Image source={{ uri: source(item.url) }} style={StyleSheet.absoluteFill} onError={() => setBroken((b) => [...b, item.id])} />
          </Pressable>
        ) : (
          <Pressable
            key={item.id}
            onPress={() => setOpening(item)}
            accessibilityLabel={t('chat.file.open', { name: item.filename })}
            style={[styles.chip, { backgroundColor: colors.card, borderColor: colors.line }]}
          >
            <FileText size={18} color={colors.text2} />
            <View style={styles.chipBody}>
              <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>
                {item.filename}
              </Text>
              <Text style={[styles.meta, { color: colors.text3 }]} numberOfLines={1}>
                {t(`chat.file.kind.${fileKind(item.filename, item.contentType)}`)} · {formatSize(item.size)}
              </Text>
            </View>
          </Pressable>
        ),
      )}
      {removed.map((item) => (
        <View key={item.id} style={[styles.chip, styles.removed, { borderColor: colors.line }]}>
          <FileX size={18} color={colors.text3} />
          <View style={styles.chipBody}>
            <Text style={[styles.name, { color: colors.text3 }]} numberOfLines={1}>
              {item.filename}
            </Text>
            <Text style={[styles.meta, { color: colors.text3 }]}>{t('chat.file.removed')}</Text>
          </View>
        </View>
      ))}
      {references.map((reference) => (
        <Pressable
          key={reference.conversationId}
          onPress={() => router.setParams({ id: reference.conversationId, n: undefined })}
          accessibilityLabel={t('chat.reference.open', { title: displayTitle(reference.title, t) })}
          style={[styles.chip, { backgroundColor: colors.card, borderColor: colors.line }]}
        >
          <MessagesSquare size={18} color={colors.text2} />
          <View style={styles.chipBody}>
            <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>
              {displayTitle(reference.title, t)}
            </Text>
            <Text style={[styles.meta, { color: colors.text3 }]}>{t('chat.reference.kind')}</Text>
          </View>
        </Pressable>
      ))}
      {opening ? <FileScreen file={opening} onClose={() => setOpening(null)} /> : null}
      {viewer}
    </View>
  )
}

/** A file's address: on the device while its message is on its way, else the server's signed link. */
const source = (url: string) => (/^(file|content):/i.test(url) ? url : onServer(url))

const styles = StyleSheet.create({
  files: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'flex-end', gap: 6, maxWidth: '85%' },
  picture: { width: 120, height: 120, borderRadius: 14, overflow: 'hidden' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 8, maxWidth: 240, minWidth: 160, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  removed: { opacity: 0.7 },
  chipBody: { flexShrink: 1, gap: 1 },
  name: { fontSize: 13 },
  meta: { fontSize: 11 },
})
