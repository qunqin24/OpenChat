import type { ToolCallPart, ToolResultPart } from '@openchat/api-client'
import * as Haptics from 'expo-haptics'
import { ImageOff, PenLine, Share2 } from 'lucide-react-native'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Image, Pressable, StyleSheet, Text, View } from 'react-native'
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated'

import { imageRequestOf, pictureSrc, picturesOf, placeholderSize, type GeneratedPicture } from '@openchat/chat-core/image-tool'

import { ContextMenu, type ContextMenuAt } from '@/components/ContextMenu'
import { serverUrl } from '@/config'
import { usePictureRefs } from '@/lib/picture-refs'
import { pictureHeaders, sharePicture } from '@/lib/picture-share'
import { toast } from '@/lib/toast'
import { useColors } from '@/theme'
import { DevelopingField } from './DevelopingField'
import { useViewer } from './genui/pictures'
import type { ViewerItem } from './PictureViewer'
import { LiveText } from './ThinkingOrb'
import { Unfold } from './Unfold'

const API = `${serverUrl}/api/v1`

/** The tallest a picture on its own is drawn: a tall one is narrowed, not cut. */
const MAX_HEIGHT = 440
/** How long a picture takes to come in over its placeholder, in ms. */
const ARRIVE_MS = 700

interface Props {
  call: ToolCallPart
  result?: ToolResultPart
  /** Pictures deleted from the library since. */
  removed?: ReadonlySet<string>
  conversationId?: string
}

/**
 * The pictures an image call made, in the reply itself (the web's
 * GeneratedImages): placeholders while they are made, then the pictures, each
 * in the card that stood for it. A call that made none is a failed step of the
 * activity, not this (Reply).
 */
export function GeneratedPictures({ call, result, removed, conversationId }: Props) {
  const { t } = useTranslation()
  const { viewer, showAll } = useViewer()
  const pick = usePictureRefs((s) => s.add)
  const [menu, setMenu] = useState<ContextMenuAt | null>(null)
  const request = imageRequestOf(call)
  const made = picturesOf(result)
  const pictures = made.filter((picture) => !removed?.has(picture.id))
  const gone = made.length - pictures.length
  // Drawn before its result: the reader watched it being made, and the
  // pictures arrive into the placeholders. From history they are simply there.
  const [watched] = useState(() => !result)
  const [settled, setSettled] = useState(0)
  const countSettled = useCallback(() => setSettled((n) => n + 1), [])

  if (result && made.length === 0) return null
  if (!request && made.length === 0) return null

  // Each call starts from a palette of its own, so two side by side differ.
  const seed = [...call.id].reduce((sum, c) => sum + c.charCodeAt(0), 0)
  // The shape asked for, so the picture takes its place without a jump; auto
  // has none yet and is drawn square.
  const shape = (request && placeholderSize(request)) ?? { width: 1, height: 1 }
  const count = pictures.length > 0 ? pictures.length : result ? 0 : (request?.count ?? 1)
  const many = count > 1

  const edit = (picture: GeneratedPicture) => (conversationId ? () => pick(conversationId, picture) : undefined)
  const items = (): ViewerItem[] =>
    pictures.map((p) => ({
      uri: pictureSrc(API, p.id),
      // Not the prompt: that is the model's words for the image model.
      title: t('chat.picture.viewer-title'),
      fileId: p.id,
      onEdit: edit(p),
    }))
  const hold = (picture: GeneratedPicture, x: number, y: number) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
    const onEdit = edit(picture)
    setMenu({
      x,
      y,
      items: [
        ...(onEdit ? [{ key: 'edit', label: t('chat.picture.edit'), icon: PenLine, onPress: onEdit }] : []),
        {
          key: 'share',
          label: t('mobile.picture-share'),
          icon: Share2,
          onPress: () => void sharePicture({ uri: pictureSrc(API, picture.id), fileId: picture.id }).catch(() => toast.error(t('chat.file.load-failed'))),
        },
      ],
    })
  }

  return (
    <View>
      {count > 0 ? (
        <View style={many ? styles.grid : null}>
          {Array.from({ length: count }, (_, i) => (
            // By place, not by picture: the card that was the placeholder becomes the picture.
            <View key={i} style={many ? styles.cell : null}>
              <Tile
                picture={pictures[i]}
                shape={shape}
                seed={seed + i * 3}
                fresh={watched}
                single={!many}
                onSettled={countSettled}
                onOpen={() => showAll(items(), i)}
                onHold={hold}
              />
            </View>
          ))}
        </View>
      ) : null}
      {watched ? (
        <Unfold open={pictures.length === 0 ? !result : settled < pictures.length}>
          <View style={styles.caption}>
            <LiveText text={t('chat.picture.making')} style={styles.captionText} />
          </View>
        </Unfold>
      ) : null}
      {gone > 0 ? <RemovedPictures count={gone} /> : null}
      <ContextMenu menu={menu} onClose={() => setMenu(null)} />
      {viewer}
    </View>
  )
}

/** A picture deleted from the library keeps its place as a muted chip, as a file deleted from a message does. */
function RemovedPictures({ count }: { count: number }) {
  const { t } = useTranslation()
  const colors = useColors()
  return (
    <View style={styles.removed}>
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={[styles.chip, { borderColor: colors.line }]}>
          <ImageOff size={16} color={colors.text3} />
          <Text style={[styles.chipText, { color: colors.text3 }]}>
            {t('chat.picture.viewer-title')} · {t('chat.file.removed')}
          </Text>
        </View>
      ))}
    </View>
  )
}

function Tile({
  picture,
  shape,
  seed,
  fresh,
  single,
  onSettled,
  onOpen,
  onHold,
}: {
  picture?: GeneratedPicture
  shape: { width: number; height: number }
  seed: number
  fresh: boolean
  single: boolean
  onSettled: () => void
  onOpen: () => void
  onHold: (picture: GeneratedPicture, x: number, y: number) => void
}) {
  const { t } = useTranslation()
  const colors = useColors()
  const reduced = useReducedMotion()
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  // The field under the picture goes once the picture is wholly in.
  const [settled, setSettled] = useState(!fresh)
  const size = picture && picture.width > 0 && picture.height > 0 ? picture : shape
  const ratio = size.width / size.height

  // A picture of another shape than was asked for takes its place gradually.
  const drawn = useSharedValue(ratio)
  useEffect(() => {
    drawn.set(withTiming(ratio, { duration: reduced ? 0 : 320 }))
  }, [ratio, reduced, drawn])
  // The cap is on a view of its own: beside an aspect ratio, a maximum width does not narrow the height with it.
  const cap = useAnimatedStyle(() => ({ maxWidth: single ? MAX_HEIGHT * drawn.value : undefined }))
  const frame = useAnimatedStyle(() => ({ aspectRatio: drawn.value }))

  const arrival = useSharedValue(fresh ? 0 : 1)
  useEffect(() => {
    if (loaded) arrival.set(withTiming(1, { duration: reduced ? 250 : ARRIVE_MS }))
  }, [loaded, reduced, arrival])
  const arriving = useAnimatedStyle(() => ({ opacity: arrival.value, transform: [{ scale: reduced ? 1 : 1.06 - 0.06 * arrival.value }] }))

  const done = loaded || failed
  useEffect(() => {
    if (!done || settled) return
    const timer = setTimeout(
      () => {
        setSettled(true)
        onSettled()
      },
      reduced ? 300 : ARRIVE_MS + 50,
    )
    return () => clearTimeout(timer)
  }, [done, settled, reduced, onSettled])

  const uri = picture ? pictureSrc(API, picture.id) : null
  return (
    <Animated.View style={[styles.room, cap]}>
    <Animated.View style={[styles.tile, { backgroundColor: colors.panel }, single ? styles.alone : styles.among, frame]}>
      {!settled ? <DevelopingField seed={seed} /> : null}
      {picture && uri ? (
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityRole="imagebutton"
          accessibilityLabel={failed ? t('mobile.retry') : t('chat.picture.open')}
          onPress={() => {
            if (!failed) return onOpen()
            setFailed(false)
            setAttempt((n) => n + 1)
          }}
          onLongPress={(event) => onHold(picture, event.nativeEvent.pageX, event.nativeEvent.pageY)}
        >
          {failed ? (
            <View style={styles.failed}>
              <ImageOff size={20} color={colors.text3} />
              <Text style={[styles.chipText, { color: colors.text3 }]}>{t('viewer.failed')}</Text>
              <Text style={[styles.chipText, { color: colors.text }]}>{t('mobile.retry')}</Text>
            </View>
          ) : (
            <Animated.View style={[StyleSheet.absoluteFill, arriving]}>
              <Image
                key={attempt}
                source={{ uri, headers: pictureHeaders(uri) }}
                style={StyleSheet.absoluteFill}
                accessibilityIgnoresInvertColors
                onLoad={() => setLoaded(true)}
                onError={() => setFailed(true)}
              />
            </Animated.View>
          )}
        </Pressable>
      ) : null}
    </Animated.View>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 6, rowGap: 6 },
  cell: { width: '48.8%' },
  room: { width: '100%' },
  tile: { width: '100%', overflow: 'hidden' },
  alone: { borderRadius: 16 },
  among: { borderRadius: 12 },
  failed: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 6, padding: 12 },
  caption: { paddingTop: 8 },
  captionText: { fontSize: 14, lineHeight: 20 },
  removed: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingTop: 6 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  chipText: { fontSize: 13, textAlign: 'center' },
})
