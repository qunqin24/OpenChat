import type { ConversationReference } from '@openchat/api-client'
import { FileText, MessagesSquare, X, type LucideIcon } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'

import { formatSize } from '@openchat/chat-core/attachments'
import { pictureSrc, type GeneratedPicture } from '@openchat/chat-core/image-tool'
import { displayTitle } from '@openchat/chat-core/titles'

import { serverUrl } from '@/config'
import type { PendingAttachment } from '@/hooks/attachments'
import { pictureHeaders } from '@/lib/picture-share'
import { useColors } from '@/theme'

/**
 * What goes with the message being written, above the box (the web's
 * AttachmentTray): pictures as thumbnails, other files as a chip with their
 * size, and the conversations it refers to; each with how its upload stands
 * and a way to take it out. Over them, what was picked for the message as
 * chips (deep research, the browser, skills), and with the thumbnails the
 * pictures picked to change.
 */

/** Something picked for the message that is neither a file nor words; a tap takes it out. */
export interface Token {
  key: string
  label: string
  Icon: LucideIcon
  removeLabel: string
  onRemove: () => void
}

export function AttachmentTray({
  tokens = [],
  pictures = [],
  onUnpickPicture,
  items,
  references,
  onRemove,
  onUnrefer,
}: {
  tokens?: Token[]
  pictures?: GeneratedPicture[]
  onUnpickPicture?: (handle: string) => void
  items: PendingAttachment[]
  references: ConversationReference[]
  onRemove: (key: string) => void
  onUnrefer: (conversationId: string) => void
}) {
  const { t } = useTranslation()
  const colors = useColors()
  const files = items.length + references.length + pictures.length > 0
  if (!files && tokens.length === 0) return null
  return (
    <>
    {tokens.length > 0 ? (
      <View style={styles.tokens}>
        {tokens.map(({ key, label, Icon, removeLabel, onRemove }) => (
          <Pressable
            key={key}
            hitSlop={6}
            onPress={onRemove}
            accessibilityRole="button"
            accessibilityLabel={removeLabel}
            style={({ pressed }) => [styles.token, { backgroundColor: pressed ? colors.press : colors.well }]}
          >
            <Icon size={15} color={colors.info} />
            <Text style={[styles.tokenText, { color: colors.info }]} numberOfLines={1}>
              {label}
            </Text>
            <X size={14} color={colors.text3} />
          </Pressable>
        ))}
      </View>
    ) : null}
    {files ? (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tray} keyboardShouldPersistTaps="handled">
      {pictures.map((picture) => {
        const uri = pictureSrc(`${serverUrl}/api/v1`, picture.id)
        return (
          <View key={picture.handle} style={[styles.thumb, { backgroundColor: colors.well, borderColor: colors.line }]}>
            <Image source={{ uri, headers: pictureHeaders(uri) }} style={StyleSheet.absoluteFill} accessibilityLabel={t('chat.picture.ref-label')} />
            <Pressable
              hitSlop={8}
              onPress={() => onUnpickPicture?.(picture.handle)}
              accessibilityLabel={t('chat.picture.ref-remove')}
              style={[styles.remove, { backgroundColor: colors.accent }]}
            >
              <X size={12} color={colors.accentFg} />
            </Pressable>
          </View>
        )
      })}
      {items.map((item) => {
        const state =
          item.status === 'error'
            ? t(`chat.file.error.${item.error ?? 'failed'}`)
            : item.status === 'ready'
              ? formatSize(item.size)
              : t('chat.file.uploading', { percent: Math.round(item.progress * 100) })
        return (
          <View
            key={item.key}
            style={[
              item.preview ? styles.thumb : styles.chip,
              { backgroundColor: colors.card, borderColor: item.status === 'error' ? colors.errInk : colors.line },
            ]}
          >
            {item.preview ? (
              <Image source={{ uri: item.preview }} style={[StyleSheet.absoluteFill, item.status !== 'ready' && styles.dim]} />
            ) : (
              <>
                <FileText size={18} color={colors.text2} />
                <View style={styles.chipBody}>
                  <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>
                    {item.name}
                  </Text>
                  <Text style={[styles.meta, { color: item.status === 'error' ? colors.errInk : colors.text3 }]}>{state}</Text>
                </View>
              </>
            )}
            {item.preview && item.status !== 'ready' ? (
              <Text style={[styles.overlay, { color: item.status === 'error' ? colors.errInk : colors.text }]}>{state}</Text>
            ) : null}
            <Pressable
              hitSlop={8}
              onPress={() => onRemove(item.key)}
              accessibilityLabel={t('chat.file.remove', { name: item.name })}
              style={[styles.remove, { backgroundColor: colors.accent }]}
            >
              <X size={12} color={colors.accentFg} />
            </Pressable>
          </View>
        )
      })}
      {references.map((reference) => (
        <View key={reference.conversationId} style={[styles.chip, { backgroundColor: colors.card, borderColor: colors.line }]}>
          <MessagesSquare size={18} color={colors.text2} />
          <View style={styles.chipBody}>
            <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>
              {displayTitle(reference.title, t)}
            </Text>
            <Text style={[styles.meta, { color: colors.text3 }]}>{t('chat.reference.kind')}</Text>
          </View>
          <Pressable
            hitSlop={8}
            onPress={() => onUnrefer(reference.conversationId)}
            accessibilityLabel={t('chat.file.remove', { name: displayTitle(reference.title, t) })}
            style={[styles.remove, { backgroundColor: colors.accent }]}
          >
            <X size={12} color={colors.accentFg} />
          </Pressable>
        </View>
      ))}
    </ScrollView>
    ) : null}
    </>
  )
}

const styles = StyleSheet.create({
  tokens: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, padding: 4 },
  token: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 32, maxWidth: '100%', paddingHorizontal: 10, borderRadius: 16 },
  tokenText: { flexShrink: 1, fontSize: 14 },
  tray: { gap: 8, paddingTop: 2, paddingRight: 6 },
  thumb: { width: 64, height: 64, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden', justifyContent: 'flex-end' },
  dim: { opacity: 0.45 },
  overlay: { fontSize: 10, textAlign: 'center', paddingBottom: 4, fontWeight: '600' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 8, width: 200, height: 56, paddingLeft: 10, paddingRight: 26, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  chipBody: { flex: 1, gap: 1 },
  name: { fontSize: 13 },
  meta: { fontSize: 11 },
  remove: { position: 'absolute', top: 4, right: 4, width: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
})
