import { Check, X } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'
import { useStore } from 'zustand'

import { formatClock } from '@openchat/chat-core/speech-input'

import { Press } from '@/components/Press'
import type { DictationState, Meter } from '@/hooks/dictation'
import { useColors } from '@/theme'

/** The message box's foot while recording (the web's .n-dictation): cancel, how loud, how long, done. */
export function DictationBar({ state, meter, onCancel, onFinish }: { state: DictationState; meter: Meter; onCancel: () => void; onFinish: () => void }) {
  const { t } = useTranslation()
  const colors = useColors()
  return (
    <View style={styles.bar}>
      <Press onPress={onCancel} scale={0.94} tint={colors.press} accessibilityRole="button" accessibilityLabel={t('chat.voice.cancel')} style={styles.round}>
        <X size={20} color={colors.text} />
      </Press>
      {state === 'transcribing' ? (
        <View style={styles.middle} accessibilityLiveRegion="polite">
          <ActivityIndicator size="small" color={colors.text3} />
          <Text style={[styles.note, { color: colors.text2 }]}>{t('chat.voice.transcribing')}</Text>
        </View>
      ) : (
        <Wave meter={meter} />
      )}
      <Press
        onPress={onFinish}
        disabled={state !== 'recording'}
        scale={0.92}
        accessibilityRole="button"
        accessibilityLabel={t('chat.voice.stop')}
        accessibilityState={{ disabled: state !== 'recording' }}
        style={styles.round}
      >
        <View style={[styles.done, { backgroundColor: colors.accent }, state !== 'recording' && styles.dim]}>
          <Check size={20} color={colors.accentFg} strokeWidth={2} />
        </View>
      </Press>
    </View>
  )
}

function Wave({ meter }: { meter: Meter }) {
  const { t } = useTranslation()
  const colors = useColors()
  const levels = useStore(meter, (s) => s.levels)
  const seconds = useStore(meter, (s) => Math.floor(s.elapsedMs / 1000))
  return (
    <View style={styles.middle} accessible accessibilityLabel={`${t('chat.voice.recording')} ${formatClock(seconds)}`}>
      <View style={styles.wave}>
        {levels.map((level, i) => (
          <View key={i} style={[styles.level, { height: 3 + Math.round(level * 21), backgroundColor: colors.text2 }]} />
        ))}
      </View>
      <Text style={[styles.clock, { color: colors.text2 }]}>{formatClock(seconds)}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  round: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  middle: { flex: 1, height: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  wave: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 2, overflow: 'hidden' },
  level: { width: 3, borderRadius: 1.5 },
  clock: { fontSize: 14, fontVariant: ['tabular-nums'] },
  note: { fontSize: 14 },
  done: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  dim: { opacity: 0.4 },
})
