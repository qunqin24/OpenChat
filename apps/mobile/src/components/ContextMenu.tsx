import type { LucideIcon } from 'lucide-react-native'
import { useEffect, useState } from 'react'
import { Modal, Pressable, StyleSheet, Text, useWindowDimensions } from 'react-native'
import Animated, { Easing, runOnJS, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useColors } from '@/theme'

export interface ContextMenuItem {
  key: string
  label: string
  icon: LucideIcon
  danger?: boolean
  onPress: () => void
}

export interface ContextMenuAt {
  /** Where the finger is, in the window. */
  x: number
  y: number
  items: ContextMenuItem[]
}

const WIDTH = 184
/** Kept clear of the screen's edges, and of the finger. */
const EDGE = 12
const OFF = 10

/**
 * What can be done with the thing held, in a small menu that opens at the
 * finger, as a right click's does at the pointer: below and to the right of
 * it, or the other way where there is no room. It grows out of that corner.
 * The page is not dimmed; a tap anywhere else puts the menu away.
 */
export function ContextMenu({ menu, onClose }: { menu: ContextMenuAt | null; onClose: () => void }) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const reduced = useReducedMotion()
  const { width, height: screen } = useWindowDimensions()
  // The last one asked for, still drawn while it goes away.
  const [drawn, setDrawn] = useState<ContextMenuAt | null>(null)
  if (menu && menu !== drawn) setDrawn(menu)
  const [height, setHeight] = useState(0)

  const open = menu !== null
  const ready = open && height > 0
  const shown = useSharedValue(0)
  useEffect(() => {
    if (ready) shown.set(withTiming(1, { duration: 200, easing: Easing.bezier(0.22, 1, 0.36, 1) }))
    else if (!open)
      shown.set(
        withTiming(0, { duration: 120 }, (done) => {
          if (done) runOnJS(setDrawn)(null)
        }),
      )
  }, [ready, open, shown])
  const grow = useAnimatedStyle(() => ({ opacity: shown.value, transform: [{ scale: reduced ? 1 : 0.8 + 0.2 * shown.value }] }))

  if (!drawn) return null
  const leftward = drawn.x + WIDTH + EDGE > width
  const upward = drawn.y + OFF + height + insets.bottom + EDGE > screen
  const left = Math.max(EDGE, leftward ? drawn.x - WIDTH : drawn.x)
  const top = Math.max(insets.top + EDGE, upward ? drawn.y - OFF - height : drawn.y + OFF)

  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="close" />
      <Animated.View
        pointerEvents={open ? 'auto' : 'none'}
        accessibilityRole="menu"
        onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
        style={[
          styles.menu,
          { left, top, backgroundColor: colors.card, boxShadow: colors.lifted, transformOrigin: `${leftward ? 'right' : 'left'} ${upward ? 'bottom' : 'top'}` },
          grow,
        ]}
      >
        {drawn.items.map(({ key, label, icon: Icon, danger, onPress }) => {
          const ink = danger ? colors.errInk : colors.text
          return (
            <Pressable
              key={key}
              accessibilityRole="menuitem"
              onPress={() => {
                onClose()
                onPress()
              }}
              style={({ pressed }) => [styles.item, pressed && { backgroundColor: danger ? colors.errFill : colors.press }]}
              >
              <Icon size={18} color={ink} strokeWidth={1.8} />
              <Text style={[styles.label, { color: ink }]} numberOfLines={1}>
                {label}
              </Text>
            </Pressable>
          )
        })}
      </Animated.View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  menu: { position: 'absolute', width: WIDTH, borderRadius: 18, padding: 6 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44, paddingHorizontal: 12, borderRadius: 12 },
  label: { flex: 1, fontSize: 15, lineHeight: 22 },
})
