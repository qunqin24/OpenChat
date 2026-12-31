import { Check } from 'lucide-react-native'
import { useEffect, useState, type ReactNode } from 'react'
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import Animated, { Easing, runOnJS, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useColors } from '@/theme'

/** How long the sheet takes to come up or go down, in ms. */
const SHEET_MS = 380
/** Quick off the mark and long to settle, as the system's own sheets move. */
const EASE = Easing.bezier(0.32, 0.72, 0, 1)
/** How far down the grip is pulled, in px, or how fast, in px/s, for the sheet to go. */
const PULL = 70
const FLICK = 900
/** Between a floating card and the screen's edges. */
const GAP = 8

/**
 * A panel from the foot of the screen over a dimmed page; a tap outside closes
 * it, and so does pulling it down by its head. The panel slides up and the page dims where it is - the dimming fades in
 * and out in place, never sliding along with the panel. The modal stays until
 * the panel has gone down.
 */
export function Sheet({
  open,
  onClose,
  title,
  floating = true,
  foot,
  children,
}: {
  open: boolean
  onClose: () => void
  title?: string
  /** A card that stands clear of the screen's edges, rounded all round (the default), rather than one joined to its foot. */
  floating?: boolean
  /** What stays under the scroll: the sheet's one button. */
  foot?: ReactNode
  children: ReactNode
}) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const reduced = useReducedMotion()
  // Still on screen while it goes down after `open` turned false.
  const [mounted, setMounted] = useState(open)
  const [height, setHeight] = useState(600)
  const shown = useSharedValue(0)
  if (open && !mounted) setMounted(true)

  useEffect(() => {
    if (!mounted) return
    const duration = reduced ? 0 : SHEET_MS
    shown.value = withTiming(open ? 1 : 0, { duration, easing: EASE }, (finished) => {
      if (finished && !open) runOnJS(setMounted)(false)
    })
  }, [open, mounted, reduced, shown])

  const dim = useAnimatedStyle(() => ({ opacity: shown.value }))
  // A floating card goes down past its own gap too, so none of it shows at rest.
  const travel = height + (floating ? GAP : 0)
  const pulled = useSharedValue(0)
  const speed = useSharedValue(0)
  const slide = useAnimatedStyle(() => ({ transform: [{ translateY: (1 - shown.value) * travel + pulled.value }] }))
  const pull = usePanGesture({
    onUpdate: (event) => {
      'worklet'
      pulled.value = Math.max(0, event.translationY)
      speed.value = event.velocityY
    },
    onFinalize: () => {
      'worklet'
      if (pulled.value > PULL || (pulled.value > 8 && speed.value > FLICK)) runOnJS(onClose)()
      // Back either way: going down, `shown` takes it the rest of the way.
      pulled.value = withTiming(0, { duration: reduced ? 0 : SHEET_MS, easing: EASE })
    },
  })

  return (
    <Modal visible={mounted} transparent animationType="none" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      {/* A modal is a window of its own, outside the app's gesture root. */}
      <GestureHandlerRootView style={styles.scrim}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.overlay }, dim]}>
        <Pressable style={styles.scrim} onPress={onClose} accessibilityLabel="close" />
      </Animated.View>
      {/* A sheet one types in rides above the keyboard. */}
      <KeyboardAvoidingView behavior="padding" style={styles.foot} pointerEvents="box-none">
        <Animated.View
          onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
          style={[
            styles.sheet,
            { backgroundColor: colors.card },
            floating ? [styles.floating, { paddingBottom: Math.max(insets.bottom, 10) + 4 }] : { paddingBottom: insets.bottom + 12 },
            slide,
          ]}
        >
          <GestureDetector gesture={pull}>
            <View style={styles.head}>
              <View style={[styles.grip, { backgroundColor: colors.track }]} />
              {title ? (
                <Text style={[styles.title, { color: colors.text }]} numberOfLines={1} accessibilityRole="header">
                  {title}
                </Text>
              ) : null}
            </View>
          </GestureDetector>
          <ScrollView bounces={false} keyboardShouldPersistTaps="handled" style={styles.scroll}>
            {children}
          </ScrollView>
          {foot}
        </Animated.View>
      </KeyboardAvoidingView>
      </GestureHandlerRootView>
    </Modal>
  )
}

/** One choice in a sheet: a label, a quieter line under it, a mark when chosen. */
export function SheetOption({
  label,
  detail,
  selected,
  disabled,
  onPress,
  right,
}: {
  label: string
  detail?: string
  selected?: boolean
  disabled?: boolean
  onPress: () => void
  right?: ReactNode
}) {
  const colors = useColors()
  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      style={({ pressed }) => [styles.option, { backgroundColor: pressed ? colors.press : 'transparent' }, disabled && styles.disabled]}
    >
      <View style={styles.optionBody}>
        <Text style={[styles.optionLabel, { color: colors.text }]}>{label}</Text>
        {detail ? <Text style={[styles.optionDetail, { color: colors.text3 }]}>{detail}</Text> : null}
      </View>
      {right ?? (selected ? <Check size={18} color={colors.text} /> : null)}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  scrim: { flex: 1 },
  foot: { flex: 1, justifyContent: 'flex-end' },
  sheet: { maxHeight: '75%', borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 12 },
  floating: { marginHorizontal: GAP, marginBottom: GAP, borderRadius: 34 },
  scroll: { flexGrow: 0, flexShrink: 1 },
  // Taller than what it shows, to be easy to take hold of.
  head: { paddingTop: 8, paddingBottom: 8, minHeight: 28 },
  grip: { alignSelf: 'center', width: 34, height: 4, borderRadius: 2 },
  title: { fontSize: 17, lineHeight: 24, fontWeight: '600', textAlign: 'center', paddingHorizontal: 24, marginTop: 10 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 18 },
  optionBody: { flex: 1, gap: 2 },
  optionLabel: { fontSize: 16, lineHeight: 23 },
  optionDetail: { fontSize: 13, lineHeight: 18 },
  disabled: { opacity: 0.45 },
})
