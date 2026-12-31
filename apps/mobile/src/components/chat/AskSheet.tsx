import { X } from 'lucide-react-native'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Modal, StyleSheet, Text, View } from 'react-native'
import { useReducedMotion } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { compileAnswer } from '@openchat/chat-core/genui/compile'

import { Button } from '@/components/Button'
import { HeaderIcon } from '@/components/Header'
import { TextInput } from '@/components/TextInput'
import { answerWords } from '@/lib/answer-words'
import { useColors } from '@/theme'

/** The longest passage quoted, as on the web (AskSelection). */
const MAX_PASSAGE = 4000

/**
 * "引用提问" on a phone: the system's selection menu takes no items of an app's,
 * so an answer's words are opened on a page of their own, to select from and
 * quote. `text` is the answer; none while closed.
 */
export function AskSheet({ text, onClose, onAsk }: { text: string | null; onClose: () => void; onAsk: (passage: string) => void }) {
  const reduced = useReducedMotion()
  return (
    <Modal visible={text !== null} animationType={reduced ? 'none' : 'slide'} onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      {text !== null ? <Page text={text} onClose={onClose} onAsk={onAsk} /> : null}
    </Modal>
  )
}

function Page({ text, onClose, onAsk }: { text: string; onClose: () => void; onAsk: (passage: string) => void }) {
  const { t } = useTranslation()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  // The words alone: an interface drawn in the answer has none to select here.
  const words = useMemo(
    () => answerWords(compileAnswer(text, false).flatMap((piece) => (piece.kind === 'markdown' ? [piece.text] : [])).join('\n\n')),
    [text],
  )
  const [selection, setSelection] = useState({ start: 0, end: 0 })
  const passage = words.slice(selection.start, selection.end).trim().slice(0, MAX_PASSAGE)
  return (
    <View style={[styles.page, { backgroundColor: colors.bg, paddingTop: insets.top, paddingBottom: insets.bottom + 12 }]}>
      <View style={styles.header}>
        <HeaderIcon onPress={onClose} label={t('mobile.ask-answer.close')}>
          <X size={22} color={colors.text} />
        </HeaderIcon>
        <Text style={[styles.title, { color: colors.text }]} accessibilityRole="header">
          {t('chat.ask-selection')}
        </Text>
        <View style={styles.side} />
      </View>
      <Text style={[styles.hint, { color: colors.text3 }]}>{t(words ? 'mobile.ask-answer.hint' : 'mobile.ask-answer.empty')}</Text>
      {/* Editable, as Android selects nothing in a field that is not; what is typed or cut goes nowhere,
          the value being held, and no keyboard comes up. */}
      <TextInput
        style={[styles.words, { color: colors.text }]}
        value={words}
        onChangeText={() => {}}
        onSelectionChange={(event) => setSelection(event.nativeEvent.selection)}
        showSoftInputOnFocus={false}
        multiline
      />
      <View style={styles.foot}>
        <Button label={t('mobile.ask-answer.quote')} disabled={!passage} onPress={() => onAsk(passage)} />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8 },
  title: { flex: 1, textAlign: 'center', fontSize: 16, fontWeight: '600' },
  side: { width: 44 },
  hint: { fontSize: 13, lineHeight: 18, paddingHorizontal: 20, paddingVertical: 8 },
  words: { flex: 1, fontSize: 16, lineHeight: 26, paddingHorizontal: 20, textAlignVertical: 'top' },
  foot: { paddingHorizontal: 20, paddingTop: 8 },
})
