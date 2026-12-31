import { ArrowDown } from 'lucide-react-native'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, useWindowDimensions } from 'react-native'
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSpring } from 'react-native-reanimated'

import { Press } from '@/components/Press'
import { useHand } from '@/hooks/hand'
import { useColors } from '@/theme'

const SIZE = 40
/** Off the screen's edge, in line with the transcript. */
const EDGE = 20

/**
 * Back to the end of the transcript. It stands on the side of the hand that
 * holds the phone, under the thumb, and slides across when that changes; in
 * the middle until the hand is known.
 */
export function JumpButton({ bottom, onPress }: { bottom: number; onPress: () => void }) {
  const { t } = useTranslation()
  const colors = useColors()
  const reduced = useReducedMotion()
  const { width } = useWindowDimensions()
  const hand = useHand((s) => s.hand)
  const aside = (width - SIZE) / 2 - EDGE
  const target = hand === 'right' ? aside : hand === 'left' ? -aside : 0
  const x = useSharedValue(target)
  useEffect(() => {
    x.set(reduced ? target : withSpring(target, { damping: 19, stiffness: 190, mass: 0.8 }))
  }, [target, reduced, x])
  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }))

  return (
    <Animated.View style={[styles.place, { bottom }, slide]}>
      <Press
        style={[styles.button, { backgroundColor: colors.card, boxShadow: colors.lifted }]}
        scale={0.92}
        accessibilityRole="button"
        onPress={onPress}
        accessibilityLabel={t('chat.scroll-bottom')}
      >
        <ArrowDown size={18} color={colors.text} />
      </Press>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  place: { position: 'absolute', alignSelf: 'center' },
  // Raised like the message box, so it stands off the text it floats over.
  button: { width: SIZE, height: SIZE, borderRadius: SIZE / 2, alignItems: 'center', justifyContent: 'center' },
})
