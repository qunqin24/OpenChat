import { Ghost } from 'lucide-react-native'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller'
import Animated, { Easing, useAnimatedProps, useAnimatedStyle, useDerivedValue, useReducedMotion, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated'
import Svg, { Circle } from 'react-native-svg'

import { greetingLines, pickGreeting } from '@openchat/chat-core/greeting'

import { Press } from '@/components/Press'
import { useUser } from '@/lib/session'
import { useColors } from '@/theme'
import { StarterIcon, STARTERS } from './StarterIcon'

/** The rings' radii on a screen 376 wide, from the point they share outward. */
const RADII = [13, 30, 53, 83, 121, 168, 226, 296]
const DESIGN_WIDTH = 376
/** How long the rings take to open, in ms, and each one's start after the last as a share of it. */
const OPEN_MS = 1500
const STAGGER = 0.05
/** What the row of starters takes under the greeting. */
const STARTERS_ROOM = 54

const AnimatedCircle = Animated.createAnimatedComponent(Circle)

/**
 * A new chat: our mark opened out to the size of the page, the greeting (the
 * web's Welcome, the same lines) at its foot where the eye goes down to the
 * message box, and the starters just above that, which fill the box to be
 * edited rather than send. While a message is being written the starters step
 * aside. A temporary chat says what it is instead, and offers no starters.
 */
export function Welcome({
  writing,
  top,
  temporary,
  onStart,
}: {
  writing: boolean
  /** The header's height, under which the rings run on. */
  top: number
  temporary: boolean
  onStart: (prompt: string) => void
}) {
  const { t } = useTranslation()
  const colors = useColors()
  const user = useUser()
  const [greeting] = useState(() => pickGreeting(greetingLines(new Date(), Boolean(user?.name)), null))
  const away = useDerivedValue(() => withTiming(writing ? 1 : 0, { duration: 200 }))
  const starters = useAnimatedStyle(() => ({ opacity: 1 - away.value }))
  // On a small screen the keyboard leaves no room for the greeting: it goes
  // rather than being cut in half under the header.
  const [room, setRoom] = useState(Infinity)
  const [height, setHeight] = useState(0)
  const crowded = room < height + (temporary ? 0 : STARTERS_ROOM)
  const fits = useDerivedValue(() => withTiming(crowded ? 0 : 1, { duration: 160 }))
  const greet = useAnimatedStyle(() => ({ opacity: fits.value }))
  return (
    <View style={styles.page} onLayout={(event) => setRoom(event.nativeEvent.layout.height)}>
      <Rings color={colors.text} top={top} />
      <Animated.View style={[styles.keep, greet]} onLayout={(event) => setHeight(event.nativeEvent.layout.height)}>
        {temporary ? (
          <View style={styles.temporary}>
            <Ghost size={30} color={colors.text} />
            <Text style={[styles.temporaryTitle, { color: colors.text }]} accessibilityRole="header">
              {t('chat.temporary.title')}
            </Text>
            <Text style={[styles.temporaryNote, { color: colors.text2 }]}>{t('chat.temporary.note')}</Text>
          </View>
        ) : (
          <Text style={[styles.greeting, { color: colors.text }]} accessibilityRole="header">
            {inTwoLines(t(greeting.key, { name: user?.name ?? '' }))}
          </Text>
        )}
      </Animated.View>
      {temporary ? null : (
        <Animated.View style={starters} pointerEvents={writing ? 'none' : 'auto'} accessibilityElementsHidden={writing} importantForAccessibility={writing ? 'no-hide-descendants' : 'auto'}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.starters} keyboardShouldPersistTaps="handled">
            {STARTERS.map((id) => (
              <Press
                key={id}
                scale={0.95}
                onPress={() => onStart(t(`chat.welcome.items.${id}.prompt`))}
                accessibilityRole="button"
                accessibilityHint={t(`chat.welcome.items.${id}.detail`)}
                style={[styles.starter, { backgroundColor: colors.bubble }]}
              >
                <StarterIcon starter={id} />
                <Text style={[styles.starterText, { color: colors.text }]}>{t(`chat.welcome.items.${id}.title`)}</Text>
              </Press>
            ))}
          </ScrollView>
        </Animated.View>
      )}
    </View>
  )
}

/** Broken after its first pause, so a short greeting stands as two lines rather than one and a bit. (Not at an English comma: those lines are long, and would come to three.) */
const inTwoLines = (line: string) => line.replace(/([，。！？]|[.!?] )\s*(?=\S)/, (mark) => `${mark.trim()}\n`)

/**
 * The mark's circles, sharing one point at the right, opening from it as the
 * page comes up - still under reduced motion. They stay where they are when
 * the keyboard lifts the page, and pale, as the greeting then lies over them.
 */
function Rings({ color, top }: { color: string; top: number }) {
  const window = useWindowDimensions()
  const reduced = useReducedMotion()
  const clock = useSharedValue(reduced ? 1 : 0)
  useEffect(() => {
    if (!reduced) clock.set(withTiming(1, { duration: OPEN_MS, easing: Easing.linear }))
  }, [reduced, clock])
  const keyboard = useReanimatedKeyboardAnimation()
  const pale = useAnimatedStyle(() => ({ opacity: 1 - 0.7 * keyboard.progress.value }))
  const scale = window.width / DESIGN_WIDTH
  return (
    <Animated.View pointerEvents="none" style={[styles.rings, { top: -top }, pale]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width={window.width} height={window.height}>
        {RADII.map((r, i) => (
          <Ring key={r} index={i} radius={r * scale} at={{ x: window.width - 32 * scale, y: window.height * 0.35 }} clock={clock} color={color} />
        ))}
      </Svg>
    </Animated.View>
  )
}

function Ring({ index, radius, at, clock, color }: { index: number; radius: number; at: { x: number; y: number }; clock: SharedValue<number>; color: string }) {
  const full = 0.62 - index * 0.07
  const { x, y } = at
  const props = useAnimatedProps(() => {
    const t = Math.min(1, Math.max(0, (clock.value - index * STAGGER) / (1 - RADII.length * STAGGER)))
    const eased = 1 - (1 - t) ** 4
    const r = radius * (0.72 + 0.28 * eased)
    return { cx: x - r, r, strokeOpacity: full * eased }
  })
  return <AnimatedCircle cy={y} stroke={color} strokeWidth={1} fill="none" animatedProps={props} />
}

const styles = StyleSheet.create({
  page: { flex: 1, justifyContent: 'flex-end' },
  rings: { position: 'absolute', left: 0, right: 0, bottom: 0, overflow: 'hidden' },
  // Its own height whatever the room, which is what the room is measured against.
  keep: { flexShrink: 0 },
  greeting: { fontFamily: 'serif', fontSize: 34, lineHeight: 46, fontWeight: '500', paddingHorizontal: 24, paddingBottom: 22 },
  temporary: { gap: 10, paddingHorizontal: 24, paddingBottom: 22 },
  temporaryTitle: { fontFamily: 'serif', fontSize: 28, lineHeight: 38, fontWeight: '500' },
  temporaryNote: { fontSize: 15, lineHeight: 23 },
  starters: { gap: 8, paddingHorizontal: 20, paddingBottom: 14 },
  starter: { flexDirection: 'row', alignItems: 'center', gap: 7, height: 40, paddingLeft: 12, paddingRight: 15, borderRadius: 20 },
  starterText: { fontSize: 14 },
})
