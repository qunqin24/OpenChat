import { router } from 'expo-router'
import { ArrowLeft } from 'lucide-react-native'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native'
import Animated, { useAnimatedStyle, useDerivedValue, withTiming } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Svg, { Path } from 'react-native-svg'

import { EdgeVeil } from '@/components/EdgeVeil'
import { Press } from '@/components/Press'
import { useColors } from '@/theme'

/** How tall a header's row of buttons is, under the status bar. */
export const HEADER = 48

/** The drawer's mark: two lines, lighter than the three of a menu. */
export function MenuIcon({ size = 22, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.6} strokeLinecap="round">
      <Path d="M4 8.5h16M4 15.5h10" />
    </Svg>
  )
}

/** One icon in a header: no ground and no edge until it is pressed. */
export function HeaderIcon({ onPress, label, disabled, children }: { onPress: () => void; label: string; disabled?: boolean; children: ReactNode }) {
  const colors = useColors()
  return (
    <Press
      onPress={onPress}
      scale={0.94}
      tint={colors.press}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      style={[styles.icon, disabled && styles.dim]}
    >
      {children}
    </Press>
  )
}

/** The way back; from a page opened by its address alone, to the chat. */
export function BackIcon() {
  const { t } = useTranslation()
  const colors = useColors()
  return (
    <HeaderIcon onPress={() => (router.canGoBack() ? router.back() : router.navigate('/'))} label={t('chat.attach.back')}>
      <ArrowLeft size={22} color={colors.text} />
    </HeaderIcon>
  )
}

/**
 * A page's header, floating over what scrolls: the way back on the left and at
 * most one action on the right, over a veil of the page's colour rather than a
 * bar. The title is the page's own first line (PageTitle); once that has gone
 * under, a small one takes its place between the buttons (`passed`).
 */
export function PageHeader({ title, passed, right }: { title: string; passed: boolean; right?: ReactNode }) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const shown = useDerivedValue(() => withTiming(passed ? 1 : 0, { duration: 160 }))
  const small = useAnimatedStyle(() => ({ opacity: shown.value }))
  return (
    <View style={[styles.header, { paddingTop: insets.top }]} pointerEvents="box-none">
      <EdgeVeil edge="top" solid={insets.top + 32} fade={44} color={colors.bg} />
      <BackIcon />
      {/* The page's title says it already: this one is for the eye. */}
      <Animated.Text style={[styles.small, { color: colors.text }, small]} numberOfLines={1} accessibilityElementsHidden importantForAccessibility="no">
        {title}
      </Animated.Text>
      {right ?? <View style={styles.icon} />}
    </View>
  )
}

/** A page's title, the first line of what scrolls. */
export function PageTitle({ children }: { children: string }) {
  const colors = useColors()
  return (
    <Text style={[styles.title, { color: colors.text }]} accessibilityRole="header">
      {children}
    </Text>
  )
}

/** Whether the page's title has gone under its header, and the scroll handler that finds out. */
export function useTitlePassed() {
  const [passed, setPassed] = useState(false)
  return { passed, onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => setPassed(event.nativeEvent.contentOffset.y > 40) }
}

const styles = StyleSheet.create({
  header: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 1, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingBottom: HEADER - 44, gap: 4 },
  small: { flex: 1, fontSize: 16, fontWeight: '600', textAlign: 'center' },
  title: { fontSize: 28, lineHeight: 37, fontWeight: '600' },
  dim: { opacity: 0.35 },
  icon: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
})
