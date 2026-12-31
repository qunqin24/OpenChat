import { StyleSheet, Text, View } from 'react-native'
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { HEADER } from '@/components/Header'
import { useToasts } from '@/lib/toast'
import { useColors } from '@/theme'

/** The toasts (lib/toast.ts), under the header: at the foot they would come up behind the keyboard, which is up as a message fails to send. */
export function Toaster() {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const toasts = useToasts((s) => s.toasts)
  return (
    <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, styles.layer, { paddingTop: insets.top + HEADER + 4 }]}>
      {toasts.map((toast) => (
        <Animated.View
          key={toast.id}
          entering={FadeInUp.duration(180)}
          exiting={FadeOutUp.duration(180)}
          style={[styles.toast, { backgroundColor: colors.accent }]}
          accessibilityLiveRegion="polite"
        >
          <Text style={[styles.text, { color: colors.accentFg }]}>{toast.text}</Text>
          {toast.detail ? <Text style={[styles.detail, { color: colors.accentFg }]}>{toast.detail}</Text> : null}
        </Animated.View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  layer: { justifyContent: 'flex-start', alignItems: 'center', paddingHorizontal: 20 },
  toast: { borderRadius: 16, paddingHorizontal: 16, paddingVertical: 12, maxWidth: 480, width: '100%', gap: 2 },
  text: { fontSize: 14, lineHeight: 20 },
  detail: { fontSize: 12, lineHeight: 17, opacity: 0.75 },
})
