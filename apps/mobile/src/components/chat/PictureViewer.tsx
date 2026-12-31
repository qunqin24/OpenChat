import { ExternalLink, PenLine, Share2, X, type LucideIcon } from 'lucide-react-native'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, Image, Linking, Modal, Pressable, StyleSheet, Text, View } from 'react-native'
import { GestureDetector, GestureHandlerRootView, useExclusiveGestures, usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture } from 'react-native-gesture-handler'
import Animated, { runOnJS, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { isHttpUrl } from '@openchat/chat-core/urls'

import { pictureHeaders, sharePicture } from '@/lib/picture-share'
import { toast } from '@/lib/toast'

/** One picture in the viewer. */
export interface ViewerItem {
  uri: string
  title: string
  /** Where the picture came from. */
  link?: string
  /** A file of the person's: saved as it was made rather than as it is drawn. */
  fileId?: string
  /** 「拿来改」, where the picture can be. */
  onEdit?: () => void
}

/** Between one picture and the next while paging, in px. */
const PAGE_GAP = 24
const MAX_ZOOM = 5
const DOUBLE_TAP_ZOOM = 2.5
/** How far, or how fast, a drag turns the page or puts the viewer away. */
const TURN = 60
const CLOSE = 120
const FLICK = 700
const MS = 220

const clamp = (value: number, limit: number) => {
  'worklet'
  return Math.min(limit, Math.max(-limit, value))
}

/** How far a picture of this shape, fitted to the stage and zoomed, can be moved each way. */
const reach = (ratio: number, width: number, height: number, scale: number) => {
  'worklet'
  const fitted = Math.min(width, height * ratio)
  return { x: Math.max(0, (fitted * scale - width) / 2), y: Math.max(0, ((fitted / ratio) * scale - height) / 2) }
}

/**
 * Pictures full screen, as a phone's gallery: swipe between them, pinch or
 * double-tap to look closer, drag down to put them away, a tap to clear the
 * buttons off. Under them what can be done with the one shown.
 */
export function PictureViewer({ items, start, onClose }: { items: ViewerItem[]; start: number; onClose: () => void }) {
  const { t } = useTranslation()
  const insets = useSafeAreaInsets()
  const reduced = useReducedMotion()
  const [index, setIndex] = useState(start)
  const [chrome, setChrome] = useState(true)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [ratios, setRatios] = useState<Record<string, number>>({})
  const [sharing, setSharing] = useState(false)
  const item = items[Math.min(index, items.length - 1)]!
  const { width, height } = size
  const step = width + PAGE_GAP
  const ratio = ratios[item.uri] ?? 1
  const ms = reduced ? 0 : MS

  const page = useSharedValue(start)
  const strip = useSharedValue(0)
  const scale = useSharedValue(1)
  const x = useSharedValue(0)
  const y = useSharedValue(0)
  const drop = useSharedValue(0)
  const from = useSharedValue({ scale: 1, x: 0, y: 0, focalX: 0, focalY: 0 })
  /** What a one-finger drag is doing, settled by how it set off. */
  const drag = useSharedValue<'move' | 'turn' | 'drop' | null>(null)

  const settle = (to: number) => {
    'worklet'
    const bound = reach(ratio, width, height, to)
    scale.set(withTiming(to, { duration: ms }))
    x.set(withTiming(clamp(x.get(), bound.x), { duration: ms }))
    y.set(withTiming(clamp(y.get(), bound.y), { duration: ms }))
  }

  const pinch = usePinchGesture({
    onActivate: (event) => {
      'worklet'
      drag.set(null)
      from.set({ scale: scale.get(), x: x.get(), y: y.get(), focalX: event.focalX - width / 2, focalY: event.focalY - height / 2 })
    },
    onUpdate: (event) => {
      'worklet'
      const was = from.get()
      const next = Math.min(MAX_ZOOM, Math.max(0.8, was.scale * event.scale))
      // What was between the fingers stays between them.
      const grown = next / was.scale
      scale.set(next)
      x.set(event.focalX - width / 2 - (was.focalX - was.x) * grown)
      y.set(event.focalY - height / 2 - (was.focalY - was.y) * grown)
    },
    onDeactivate: () => {
      'worklet'
      settle(Math.max(1, scale.get()))
    },
  })

  const pan = usePanGesture({
    maxPointers: 1,
    minDistance: 8,
    onActivate: (event) => {
      'worklet'
      const across = Math.abs(event.velocityX) > Math.abs(event.velocityY)
      drag.set(scale.get() > 1.01 ? 'move' : across ? 'turn' : 'drop')
      from.set({ scale: scale.get(), x: x.get(), y: y.get(), focalX: 0, focalY: 0 })
    },
    onUpdate: (event) => {
      'worklet'
      const mode = drag.get()
      if (mode === 'move') {
        const bound = reach(ratio, width, height, scale.get())
        x.set(clamp(from.get().x + event.translationX, bound.x))
        y.set(clamp(from.get().y + event.translationY, bound.y))
      } else if (mode === 'turn') {
        // Past the first or the last there is nothing to go to: it gives a little and no more.
        const past = (page.get() === 0 && event.translationX > 0) || (page.get() === items.length - 1 && event.translationX < 0)
        strip.set(-page.get() * step + event.translationX * (past ? 0.3 : 1))
      } else if (mode === 'drop') {
        drop.set(Math.max(0, event.translationY))
      }
    },
    onDeactivate: (event) => {
      'worklet'
      const mode = drag.get()
      if (mode === 'turn') {
        const way = event.translationX < -TURN || event.velocityX < -FLICK ? 1 : event.translationX > TURN || event.velocityX > FLICK ? -1 : 0
        const to = Math.min(items.length - 1, Math.max(0, page.get() + way))
        if (to !== page.get()) {
          page.set(to)
          scale.set(1)
          x.set(0)
          y.set(0)
          runOnJS(setIndex)(to)
        }
        strip.set(withTiming(-to * step, { duration: ms }))
      } else if (mode === 'drop') {
        if (drop.get() > CLOSE || (drop.get() > 16 && event.velocityY > FLICK)) runOnJS(onClose)()
        else drop.set(withTiming(0, { duration: ms }))
      }
      drag.set(null)
    },
  })

  const toggleChrome = () => setChrome((shown) => !shown)
  const double = useTapGesture({
    numberOfTaps: 2,
    maxDistance: 16,
    onDeactivate: (event) => {
      'worklet'
      if (event.canceled) return
      if (scale.get() > 1.01) return settle(1)
      const bound = reach(ratio, width, height, DOUBLE_TAP_ZOOM)
      scale.set(withTiming(DOUBLE_TAP_ZOOM, { duration: ms }))
      x.set(withTiming(clamp((width / 2 - event.x) * (DOUBLE_TAP_ZOOM - 1), bound.x), { duration: ms }))
      y.set(withTiming(clamp((height / 2 - event.y) * (DOUBLE_TAP_ZOOM - 1), bound.y), { duration: ms }))
    },
  })
  const single = useTapGesture({
    maxDistance: 12,
    onDeactivate: (event) => {
      'worklet'
      if (!event.canceled) runOnJS(toggleChrome)()
    },
  })
  const taps = useExclusiveGestures(double, single)
  const gesture = useSimultaneousGestures(pinch, pan, taps)

  const stripStyle = useAnimatedStyle(() => ({ transform: [{ translateX: strip.value }, { translateY: drop.value }] }))
  const dim = useAnimatedStyle(() => ({ opacity: 1 - Math.min(0.7, drop.value / 400) }))

  const source = item.link && isHttpUrl(item.link) ? item.link : undefined
  const share = async () => {
    setSharing(true)
    try {
      await sharePicture(item)
    } catch {
      toast.error(t('chat.file.load-failed'))
    } finally {
      setSharing(false)
    }
  }

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      {/* A modal is a window of its own, outside the app's gesture root. */}
      <GestureHandlerRootView style={styles.fill}>
        <Animated.View style={[StyleSheet.absoluteFill, styles.ground, dim]} />
        <GestureDetector gesture={gesture}>
          <View
            style={styles.fill}
            collapsable={false}
            onLayout={(event) => {
              const next = event.nativeEvent.layout
              setSize({ width: next.width, height: next.height })
              strip.set(-page.get() * (next.width + PAGE_GAP))
            }}
          >
            <Animated.View style={[styles.fill, stripStyle]}>
              {width > 0
                ? items.map((each, i) =>
                    Math.abs(i - index) <= 1 ? (
                      <Page
                        key={`${i}:${each.uri}`}
                        item={each}
                        at={i}
                        left={i * step}
                        width={width}
                        page={page}
                        scale={scale}
                        x={x}
                        y={y}
                        onRatio={(value) => setRatios((all) => (all[each.uri] === value ? all : { ...all, [each.uri]: value }))}
                      />
                    ) : null,
                  )
                : null}
            </Animated.View>
          </View>
        </GestureDetector>
        {chrome ? (
          <>
            <View style={[styles.top, { paddingTop: insets.top + 4 }]} pointerEvents="box-none">
              <Pressable style={styles.round} onPress={onClose} accessibilityRole="button" accessibilityLabel={t('viewer.close')}>
                <X size={22} color="#fff" />
              </Pressable>
              <Text style={styles.count} accessibilityLiveRegion="polite">
                {items.length > 1 ? t('viewer.count', { index: index + 1, total: items.length }) : ''}
              </Text>
              <View style={styles.round} />
            </View>
            <View style={[styles.bottom, { paddingBottom: insets.bottom + 12 }]} pointerEvents="box-none">
              {item.title ? (
                <Text style={styles.title} numberOfLines={2}>
                  {item.title}
                </Text>
              ) : null}
              <View style={styles.actions}>
                {item.onEdit ? (
                  <Action
                    icon={PenLine}
                    label={t('chat.picture.edit')}
                    onPress={() => {
                      item.onEdit?.()
                      onClose()
                    }}
                  />
                ) : null}
                <Action icon={Share2} label={t('mobile.picture-share')} busy={sharing} onPress={() => void share()} />
                {source ? <Action icon={ExternalLink} label={t('viewer.source')} onPress={() => void Linking.openURL(source)} /> : null}
              </View>
            </View>
          </>
        ) : null}
      </GestureHandlerRootView>
    </Modal>
  )
}

function Page({
  item,
  at,
  left,
  width,
  page,
  scale,
  x,
  y,
  onRatio,
}: {
  item: ViewerItem
  at: number
  left: number
  width: number
  page: SharedValue<number>
  scale: SharedValue<number>
  x: SharedValue<number>
  y: SharedValue<number>
  onRatio: (ratio: number) => void
}) {
  const { t } = useTranslation()
  const [state, setState] = useState<'loading' | 'loaded' | 'failed'>('loading')
  const [attempt, setAttempt] = useState(0)
  const zoom = useAnimatedStyle(() => ({
    transform: page.value === at ? [{ translateX: x.value }, { translateY: y.value }, { scale: scale.value }] : [{ translateX: 0 }, { translateY: 0 }, { scale: 1 }],
  }))
  return (
    <View style={[styles.page, { left, width }]}>
      {state === 'loading' ? <ActivityIndicator color="#999" style={StyleSheet.absoluteFill} /> : null}
      {state === 'failed' ? (
        <View style={styles.failed}>
          <Text style={styles.title}>{t('viewer.failed')}</Text>
          <Pressable
            style={styles.action}
            accessibilityRole="button"
            onPress={() => {
              setState('loading')
              setAttempt((n) => n + 1)
            }}
          >
            <Text style={styles.actionLabel}>{t('mobile.retry')}</Text>
          </Pressable>
        </View>
      ) : (
        <Animated.View style={[styles.fill, zoom]}>
          <Image
            key={attempt}
            source={{ uri: item.uri, headers: pictureHeaders(item.uri) }}
            style={styles.fill}
            resizeMode="contain"
            // Whole, not shrunk to the screen: it is zoomed into.
            resizeMethod="scale"
            accessibilityLabel={item.title}
            accessibilityIgnoresInvertColors
            onLoad={(event) => {
              setState('loaded')
              const { width: w, height: h } = event.nativeEvent.source
              if (w > 0 && h > 0) onRatio(w / h)
            }}
            onError={() => setState('failed')}
          />
        </Animated.View>
      )}
    </View>
  )
}

function Action({ icon: Icon, label, busy, onPress }: { icon: LucideIcon; label: string; busy?: boolean; onPress: () => void }) {
  return (
    <Pressable style={({ pressed }) => [styles.action, pressed && styles.pressed]} disabled={busy} onPress={onPress} accessibilityRole="button">
      {busy ? <ActivityIndicator size="small" color="#fff" /> : <Icon size={18} color="#fff" />}
      <Text style={styles.actionLabel}>{label}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  ground: { backgroundColor: '#000' },
  page: { position: 'absolute', top: 0, bottom: 0, overflow: 'hidden' },
  failed: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  top: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12 },
  round: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22 },
  count: { color: '#fff', fontSize: 15, fontWeight: '600', textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 6 },
  bottom: { position: 'absolute', bottom: 0, left: 0, right: 0, gap: 12, paddingHorizontal: 16 },
  title: { color: '#ddd', fontSize: 13, lineHeight: 18, textAlign: 'center', textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 6 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 },
  action: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingHorizontal: 18, borderRadius: 22, backgroundColor: 'rgba(40,40,40,0.82)' },
  pressed: { opacity: 0.7 },
  actionLabel: { color: '#fff', fontSize: 14, fontWeight: '500' },
})
