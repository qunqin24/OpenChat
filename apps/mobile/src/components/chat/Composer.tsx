import type { ChatModel, ReasoningEffort } from '@openchat/api-client'
import * as Haptics from 'expo-haptics'
import { ArrowUp, Mic, Plus } from 'lucide-react-native'
import { useEffect, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Keyboard, StyleSheet, Text, View } from 'react-native'
import Animated, { Easing, useAnimatedStyle, useDerivedValue, useReducedMotion, withTiming } from 'react-native-reanimated'

import { mentionAt } from '@openchat/chat-core/skill-mention'

import { ModelIcon } from '@/components/ModelIcon'
import { Press } from '@/components/Press'
import { TextInput, type InputHandle } from '@/components/TextInput'
import type { DictationState, Meter } from '@/hooks/dictation'
import { useColors } from '@/theme'
import { DictationBar } from './DictationBar'
import { SkillList, type SkillChoices } from './SkillList'

interface Props {
  value: string
  onChange: (value: string) => void
  onSend: () => void
  /** A run is going: the button stops it. */
  onStop?: () => void
  busy: boolean
  /** The conversation ends on a refused message: this is its editor. */
  revising: boolean
  /** The model the next run answers with, and how hard it thinks; no effort where the model has no levels. */
  model?: ChatModel
  effort?: ReasoningEffort
  /** Opens the effort slider (EffortSlider), or the models (ModelSheet) where there are no levels. */
  onPickModel: () => void
  /** Two lines and its tools, rather than one line at rest. The view's to say, as it makes room for the box. */
  open: boolean
  onFocusChange: (focused: boolean) => void
  input: RefObject<InputHandle | null>
  /** Opens what can go with the message (AttachMenu). */
  onAttach: () => void
  /** The files and conversations going with it, above the box. */
  tray?: React.ReactNode
  /** How full the context window is (ContextMeter), beside the send button. */
  meter?: React.ReactNode
  /** What the box asks for, where that is not simply a message. */
  placeholder?: string
  /** Where the caret or the selection is, for what is dictated to land there. */
  onSelect: (selection: { start: number; end: number }) => void
  /** The microphone, where the server offers voice input. */
  voice?: { state: DictationState; meter: Meter; onStart: () => void; onFinish: () => void; onCancel: () => void }
  /** Skills typed for with /, where they can be picked. */
  skills?: SkillChoices
}

/**
 * The message box, the one thing on the page that floats: at rest a single
 * line, and while a message is being written two, the second with the model
 * and how hard it thinks named as one (as ChatGPT's app has it), so both are
 * seen where the message is sent from. Web search is switched in the + menu
 * (AttachMenu). The send button comes in once there is something to send, and
 * stops a run while one is going; the microphone stands where it will come in,
 * and while it records the box's foot is the recording's (DictationBar). A /
 * lists the skills in the box.
 */
export function Composer(props: Props) {
  const { t } = useTranslation()
  const colors = useColors()
  const canSend = props.value.trim().length > 0 && !props.busy
  const stopping = Boolean(props.onStop)
  const { input, open, onFocusChange } = props
  // Android keeps the focus when back lowers the keyboard; the box is done with
  // when the keyboard is, so it lets go and folds up.
  useEffect(() => {
    const subscription = Keyboard.addListener('keyboardDidHide', () => input.current?.blur())
    return () => subscription.remove()
  }, [input])
  // A question's panel taking its place takes the focus too, and says nothing.
  useEffect(() => () => onFocusChange(false), [onFocusChange])

  // The / being typed at the caret, and the one the list was closed on.
  const [caret, setCaret] = useState(0)
  const [dismissed, setDismissed] = useState<number | null>(null)
  const mention = props.skills ? mentionAt(props.value, caret) : null
  if (!mention && dismissed !== null) setDismissed(null)
  const pickSkill = (name: string) => {
    if (!mention) return
    // The / and what was typed after it go; the skill is picked.
    props.onChange(props.value.slice(0, mention.start) + props.value.slice(caret))
    props.skills?.onPick(name)
    setCaret(mention.start)
    requestAnimationFrame(() => input.current?.setSelection(mention.start, mention.start))
  }
  const voice = props.voice
  const dictating = voice !== undefined && (voice.state === 'recording' || voice.state === 'transcribing')

  const mic = voice ? (
    <Press
      onPress={voice.onStart}
      disabled={voice.state !== 'idle'}
      scale={0.94}
      tint={colors.press}
      accessibilityRole="button"
      accessibilityLabel={t('chat.voice.start')}
      style={styles.round}
    >
      <Mic size={21} color={colors.text} />
    </Press>
  ) : null

  const plus = (
    <Press onPress={props.onAttach} scale={0.94} tint={colors.press} accessibilityRole="button" accessibilityLabel={t('chat.attach.menu')} style={styles.round}>
      <Plus size={22} color={colors.text} />
    </Press>
  )
  const send = (
    <SendButton
      shown={stopping || canSend}
      stopping={stopping}
      onPress={() => {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
        if (stopping) props.onStop?.()
        else props.onSend()
      }}
    />
  )
  const { model, effort } = props
  const level = effort ? t(`chat.thinking.${effort}`) : ''

  return (
    <View style={[styles.box, { backgroundColor: colors.card, boxShadow: colors.raised }]}>
      {props.revising ? <Text style={[styles.revise, { color: colors.errInk }]}>{t('chat.revise.label')}</Text> : null}
      {mention && open && dismissed !== mention.start && props.skills ? (
        <SkillList skills={props.skills} query={mention.query} onPick={pickSkill} onClose={() => setDismissed(mention.start)} />
      ) : null}
      {props.tray}
      {/* The input keeps its place in the tree in both shapes, so growing on focus does not lose the focus. */}
      <View style={open ? null : styles.line}>
        {open ? null : plus}
        <TextInput
          ref={input}
          style={[styles.input, open ? styles.inputOpen : styles.inputLine, { color: colors.text }]}
          placeholder={props.placeholder ?? t('chat.placeholder')}
          placeholderTextColor={colors.text3}
          value={props.value}
          onChangeText={props.onChange}
          onSelectionChange={(event) => {
            setCaret(event.nativeEvent.selection.start)
            props.onSelect(event.nativeEvent.selection)
          }}
          onFocus={() => onFocusChange(true)}
          onBlur={() => onFocusChange(false)}
          multiline
        />
        {open ? null : mic}
        {open ? null : send}
      </View>
      {dictating ? (
        <DictationBar state={voice.state} meter={voice.meter} onCancel={voice.onCancel} onFinish={voice.onFinish} />
      ) : open ? (
        <View style={styles.line}>
          {plus}
          <Press
            onPress={props.onPickModel}
            scale={0.97}
            tint={colors.press}
            accessibilityRole="button"
            accessibilityLabel={model ? [model.name, level && t('chat.thinking.current', { level })].filter(Boolean).join(', ') : t('chat.model.pick')}
            style={styles.pick}
          >
            {model ? <ModelIcon providerId={model.providerId} family={model.family} name={model.name} size={18} /> : null}
            <Text style={[styles.model, { color: colors.text }]} numberOfLines={1}>
              {model?.name ?? t('chat.model.pick')}
            </Text>
            {level ? <Text style={[styles.level, { color: colors.text3 }]}>{level}</Text> : null}
          </Press>
          <View style={styles.spacer} />
          {props.meter}
          {mic}
          {send}
        </View>
      ) : null}
    </View>
  )
}

/** Send, or stop: an ink disc that grows in when there is something for it to do, and takes no room until then. */
function SendButton({ shown, stopping, onPress }: { shown: boolean; stopping: boolean; onPress: () => void }) {
  const { t } = useTranslation()
  const colors = useColors()
  const reduced = useReducedMotion()
  const on = useDerivedValue(() => withTiming(shown ? 1 : 0, { duration: reduced ? 0 : 260, easing: Easing.bezier(0.32, 0.72, 0, 1) }))
  const grow = useAnimatedStyle(() => ({ width: 44 * on.value, opacity: on.value, transform: [{ scale: 0.4 + 0.6 * on.value }] }))
  return (
    <Animated.View style={[styles.sendRoom, grow]} pointerEvents={shown ? 'auto' : 'none'} accessibilityElementsHidden={!shown} importantForAccessibility={shown ? 'auto' : 'no-hide-descendants'}>
      <Press
        accessibilityRole="button"
        accessibilityLabel={stopping ? t('chat.stop') : t('chat.send')}
        disabled={!shown}
        hitSlop={4}
        scale={0.92}
        onPress={onPress}
        style={[styles.send, { backgroundColor: colors.accent }]}
      >
        {stopping ? <View style={[styles.stop, { backgroundColor: colors.accentFg }]} /> : <ArrowUp size={20} color={colors.accentFg} strokeWidth={2} />}
      </Press>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  box: { borderRadius: 28, padding: 6 },
  line: { flexDirection: 'row', alignItems: 'center' },
  revise: { fontSize: 13, lineHeight: 18, paddingHorizontal: 12, paddingTop: 6 },
  input: { fontSize: 16, lineHeight: 24, textAlignVertical: 'top' },
  inputLine: { flex: 1, height: 44, paddingHorizontal: 4, paddingVertical: 10 },
  inputOpen: { minHeight: 64, maxHeight: 176, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 6 },
  round: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  pick: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 44, paddingLeft: 6, paddingRight: 10, flexShrink: 1 },
  model: { flexShrink: 1, fontSize: 15, fontWeight: '600' },
  level: { fontSize: 15, fontWeight: '600' },
  spacer: { flex: 1 },
  sendRoom: { height: 44, alignItems: 'center', justifyContent: 'center' },
  send: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  stop: { width: 12, height: 12, borderRadius: 3 },
})
