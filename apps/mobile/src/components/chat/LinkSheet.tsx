import * as Clipboard from 'expo-clipboard'
import { ArrowUpRight, Check, Copy } from 'lucide-react-native'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, Image, Linking, StyleSheet, Text, View } from 'react-native'

import { siteName } from '@openchat/chat-core/urls'

import { Sheet, SheetOption } from '@/components/Sheet'
import { linkPreviewImage, useLinkPreview } from '@/hooks/link-preview'
import { pictureHeaders } from '@/lib/picture-share'
import { useColors } from '@/theme'
import { SourceMark } from './SourceMark'

/**
 * Where a link held down goes: the page's picture, site, title and summary
 * where the server has read it, its address in any case, and what to do with
 * it (the web's card on hover).
 */
export function LinkSheet({ url, conversationId, open, onClose }: { url: string; conversationId: string | null; open: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  const colors = useColors()
  const preview = useLinkPreview(open ? conversationId : null, url)
  const page = preview.data
  const [copied, setCopied] = useState(false)
  const [pictureFailed, setPictureFailed] = useState(false)
  const picture = conversationId && page?.image && !pictureFailed ? linkPreviewImage(conversationId, url) : null
  return (
    <Sheet open={open} onClose={onClose}>
      <View style={styles.body}>
        {picture ? (
          <Image
            source={{ uri: picture, headers: pictureHeaders(picture) }}
            style={[styles.picture, { backgroundColor: colors.panel }]}
            onError={() => setPictureFailed(true)}
          />
        ) : null}
        <View style={styles.site}>
          <SourceMark url={url} size={20} />
          <Text style={[styles.siteName, { color: colors.text2 }]} numberOfLines={1}>
            {page?.siteName || siteName(url)}
          </Text>
          {preview.isFetching ? <ActivityIndicator size="small" color={colors.text3} /> : null}
        </View>
        {page?.title ? (
          <Text style={[styles.title, { color: colors.text }]} numberOfLines={3}>
            {page.title}
          </Text>
        ) : null}
        {page?.description ? (
          <Text style={[styles.description, { color: colors.text2 }]} numberOfLines={4}>
            {page.description}
          </Text>
        ) : null}
        <Text style={[styles.address, { color: colors.text3 }]} numberOfLines={4} selectable>
          {url}
        </Text>
      </View>
      <SheetOption
        label={t('chat.link-open')}
        right={<ArrowUpRight size={18} color={colors.text2} />}
        onPress={() => {
          onClose()
          void Linking.openURL(url)
        }}
      />
      <SheetOption
        label={copied ? t('chat.link-copied') : t('chat.link-copy')}
        right={copied ? <Check size={18} color={colors.text2} /> : <Copy size={18} color={colors.text2} />}
        onPress={() =>
          void Clipboard.setStringAsync(url).then(() => {
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          })
        }
      />
    </Sheet>
  )
}

const styles = StyleSheet.create({
  body: { gap: 8, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 12 },
  // The usual shape of a page's sharing picture, held before it has loaded.
  picture: { width: '100%', aspectRatio: 1.91, borderRadius: 16 },
  site: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 22 },
  siteName: { flexShrink: 1, fontSize: 13 },
  title: { fontSize: 17, lineHeight: 24, fontWeight: '600' },
  description: { fontSize: 14, lineHeight: 21 },
  address: { fontSize: 13, lineHeight: 18 },
})
