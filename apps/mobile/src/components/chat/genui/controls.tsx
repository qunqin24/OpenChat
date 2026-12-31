import * as Haptics from 'expo-haptics'
import { Minus, Plus } from 'lucide-react-native'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Keyboard, Pressable, StyleSheet, Text, View, type KeyboardTypeOptions, type StyleProp, type TextStyle, type ViewStyle } from 'react-native'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'

import { finite, fit, rangeOf, withUnit } from '@openchat/chat-core/genui/controls'
import type { Option } from '@openchat/chat-core/genui/resolve'

import { Button } from '@/components/Button'
import { Sheet } from '@/components/Sheet'
import { Toggle } from '@/components/Toggle'
import { TextInput, type InputHandle } from '@/components/TextInput'
import { useColors } from '@/theme'

/**
 * The controls of an answer's interface, drawn natively (the web's
 * genui/controls.tsx). Each shows the value the answer's script gives it and
 * hands back the one the reader chose.
 */
type Props = Record<string, unknown>
const str = (value: unknown) => (typeof value === 'string' ? value : '')
const change = (props: Props, value: unknown) => (props.onChange as (value: unknown) => void)(value)

function Field({ label, value, children }: { label: string; value?: string; children: ReactNode }) {
  const colors = useColors()
  return (
    <View style={styles.field}>
      {label || value ? (
        <View style={styles.head}>
          <Text style={[styles.label, { color: colors.text2 }]}>{label}</Text>
          {value ? <Text style={[styles.value, { color: colors.text }]}>{value}</Text> : null}
        </View>
      ) : null}
      {children}
    </View>
  )
}

const KNOB = 24

export function SliderControl(p: Props) {
  const colors = useColors()
  const [width, setWidth] = useState(0)
  const range = rangeOf(p)
  const value = Math.min(range.max, Math.max(range.min, finite(p.value) ?? range.min))
  const shown = withUnit(finite(p.value) ?? range.min, str(p.unit))
  const last = useRef(value)
  const at = ((value - range.min) / (range.max - range.min)) * Math.max(0, width - KNOB)

  const set = (next: number) => {
    const fitted = fit(next, range)
    if (fitted === value) return
    // One tick a step, however many times a drag reports it before it is drawn.
    if (fitted !== last.current) void Haptics.selectionAsync()
    last.current = fitted
    change(p, fitted)
  }
  const reach = (x: number) => {
    if (width > KNOB) set(range.min + (Math.min(1, Math.max(0, (x - KNOB / 2) / (width - KNOB)))) * (range.max - range.min))
  }
  // Sideways is the slider's - before the drawer's swipe takes it - and up and
  // down the conversation's. On the JS thread: that is where the answer runs.
  const pan = usePanGesture({
    runOnJS: true,
    activeOffsetX: [-3, 3],
    failOffsetY: [-10, 10],
    onActivate: (event) => reach(event.x),
    onUpdate: (event) => reach(event.x),
  })

  return (
    <Field label={str(p.label)} value={shown}>
      <GestureDetector gesture={pan}>
        <View
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={str(p.label) || undefined}
          accessibilityValue={{ text: shown }}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={(event) => set(value + (event.nativeEvent.actionName === 'increment' ? range.step : -range.step))}
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
          style={styles.slider}
        >
          <Pressable accessible={false} style={styles.sliderTouch} onPress={(event) => reach(event.nativeEvent.locationX)}>
            <View pointerEvents="none" style={[styles.track, { backgroundColor: colors.line }]}>
              <View style={[styles.fill, { width: at + KNOB / 2, backgroundColor: colors.accent }]} />
            </View>
            <View pointerEvents="none" style={[styles.knob, { left: at }]} />
          </Pressable>
        </View>
      </GestureDetector>
    </Field>
  )
}

interface TypedProps {
  label: string
  /** What the field shows and the sheet edits. */
  text: string
  placeholder?: string
  multiline?: boolean
  keyboardType?: KeyboardTypeOptions
  onChangeText: (text: string) => void
  onClose?: () => void
  style: StyleProp<ViewStyle>
  textStyle: StyleProp<TextStyle>
}

/**
 * A field in the transcript shows its value, and is typed into in a sheet: an
 * input inside the inverted list is scrolled by Android to where it would be
 * were the list the right way up, so the first key threw it off the screen.
 */
function Typed({ label, text, placeholder, multiline, keyboardType, onChangeText, onClose, style, textStyle }: TypedProps) {
  const { t } = useTranslation()
  const colors = useColors()
  const [open, setOpen] = useState(false)
  const input = useRef<InputHandle>(null)
  // Once the sheet is up: a modal on Android raises no keyboard for `autoFocus`.
  useEffect(() => {
    if (!open) return
    const timer = setTimeout(() => input.current?.focus(), 300)
    return () => clearTimeout(timer)
  }, [open])
  const close = () => {
    Keyboard.dismiss()
    setOpen(false)
    onClose?.()
  }
  return (
    <>
      <Pressable style={style} onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel={label || placeholder} accessibilityValue={{ text }}>
        <Text style={[textStyle, { color: text ? colors.text : colors.text3 }]} numberOfLines={multiline ? undefined : 1}>
          {text || placeholder}
        </Text>
      </Pressable>
      <Sheet open={open} onClose={close} title={label || undefined}>
        {/* A touch in the sheet is not one on the answer, whose place is held by where it was last touched. */}
        <View style={styles.editor} onTouchStart={(event) => event.stopPropagation()}>
          <TextInput
            ref={input}
            style={[styles.input, multiline && styles.multiline, { color: colors.text, backgroundColor: colors.field }]}
            value={text}
            placeholder={placeholder}
            placeholderTextColor={colors.text3}
            accessibilityLabel={label || placeholder}
            keyboardType={keyboardType}
            multiline={multiline}
            onChangeText={onChangeText}
            onSubmitEditing={multiline ? undefined : close}
          />
          <Button label={t('mobile.document-done')} onPress={close} />
        </View>
      </Sheet>
    </>
  )
}

export function NumberControl(p: Props) {
  const { t } = useTranslation()
  const colors = useColors()
  // What is being typed, which need not be a number yet ("", "-", "1.").
  const [draft, setDraft] = useState<string | null>(null)
  const value = finite(p.value) ?? 0
  const min = finite(p.min)
  const max = finite(p.max)
  const step = finite(p.step) || 1
  const nudge = (by: number) => {
    setDraft(null)
    change(p, fit(value + by, { min, max, step: step <= 1 ? step : undefined }))
  }
  const least = min !== undefined && value <= min
  const most = max !== undefined && value >= max
  return (
    <Field label={str(p.label)}>
      <View style={[styles.number, { backgroundColor: colors.field }]}>
        <Pressable style={[styles.nudge, least && styles.dim]} disabled={least} onPress={() => nudge(-step)} accessibilityRole="button" accessibilityLabel={t('chat.genui.decrease')}>
          <Minus size={18} color={colors.text2} />
        </Pressable>
        <Typed
          label={str(p.label)}
          text={draft ?? String(value)}
          keyboardType="numeric"
          onChangeText={(raw) => {
            const typed = raw.replace(',', '.')
            setDraft(typed)
            const number = Number(typed)
            if (typed.trim() !== '' && Number.isFinite(number)) change(p, fit(number, { min, max }))
          }}
          onClose={() => setDraft(null)}
          style={styles.numberValue}
          textStyle={styles.numberText}
        />
        {str(p.unit) ? <Text style={[styles.label, { color: colors.text2 }]}>{str(p.unit)}</Text> : null}
        <Pressable style={[styles.nudge, most && styles.dim]} disabled={most} onPress={() => nudge(step)} accessibilityRole="button" accessibilityLabel={t('chat.genui.increase')}>
          <Plus size={18} color={colors.text2} />
        </Pressable>
      </View>
    </Field>
  )
}

export function TextControl(p: Props) {
  const colors = useColors()
  const multiline = p.multiline === true
  return (
    <Field label={str(p.label)}>
      <Typed
        label={str(p.label)}
        text={str(p.value)}
        placeholder={str(p.placeholder) || undefined}
        multiline={multiline}
        onChangeText={(value) => change(p, value)}
        style={[styles.input, multiline && styles.multiline, { backgroundColor: colors.field }]}
        textStyle={styles.inputText}
      />
    </Field>
  )
}

/** Its options side by side, wrapping, however many: there is no native menu to fold them into. */
export function SelectControl(p: Props) {
  const id = useId()
  const colors = useColors()
  const options = (p.options as Option[] | undefined) ?? []
  return (
    <Field label={str(p.label)}>
      <View style={styles.options} accessibilityRole="radiogroup" accessibilityLabel={str(p.label) || undefined}>
        {options.map((option, i) => {
          const chosen = option.value === p.value
          return (
            <Pressable
              key={`${id}${i}`}
              onPress={() => change(p, option.value)}
              accessibilityRole="radio"
              accessibilityState={{ checked: chosen }}
              style={[styles.option, { backgroundColor: chosen ? colors.accent : colors.field }]}
            >
              <Text style={[styles.optionText, { color: chosen ? colors.accentFg : colors.text }]}>{option.label}</Text>
            </Pressable>
          )
        })}
      </View>
    </Field>
  )
}

export function SwitchControl(p: Props) {
  const colors = useColors()
  return (
    <View style={styles.switch}>
      <Text style={[styles.switchLabel, { color: colors.text }]}>{str(p.label)}</Text>
      <Toggle value={p.checked === true} onValueChange={(checked) => change(p, checked)} />
    </View>
  )
}

export function ProgressBar(p: Props) {
  const colors = useColors()
  const max = finite(p.max) || 100
  const share = Math.min(100, Math.max(0, ((finite(p.value) ?? 0) / max) * 100))
  const fills: Record<string, string> = { info: colors.info, success: colors.success, warning: colors.warning, danger: colors.errInk }
  return (
    <Field label={str(p.label)} value={`${Math.round(share)}%`}>
      <View style={[styles.track, { backgroundColor: colors.line }]}>
        <View style={[styles.fill, { width: `${share}%`, backgroundColor: fills[str(p.tone)] ?? colors.text }]} />
      </View>
    </Field>
  )
}

const styles = StyleSheet.create({
  field: { gap: 6 },
  head: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 },
  label: { flexShrink: 1, fontSize: 13, lineHeight: 18 },
  value: { fontSize: 15, lineHeight: 20, fontWeight: '600', fontVariant: ['tabular-nums'] },
  slider: { height: 40 },
  sliderTouch: { flex: 1, justifyContent: 'center' },
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3 },
  knob: { position: 'absolute', top: (40 - KNOB) / 2, width: KNOB, height: KNOB, borderRadius: KNOB / 2, backgroundColor: '#ffffff', boxShadow: '0 1px 4px rgba(0, 0, 0, 0.3)' },
  number: { flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch', maxWidth: 220, height: 44, borderRadius: 14, paddingHorizontal: 2 },
  nudge: { width: 36, height: 40, alignItems: 'center', justifyContent: 'center' },
  numberValue: { flex: 1, minWidth: 0, alignSelf: 'stretch', justifyContent: 'center' },
  numberText: { fontSize: 16, textAlign: 'center' },
  inputText: { fontSize: 16, lineHeight: 22 },
  editor: { gap: 10 },
  dim: { opacity: 0.35 },
  input: { minHeight: 44, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10, fontSize: 16 },
  multiline: { minHeight: 88, textAlignVertical: 'top' },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  option: { minHeight: 38, justifyContent: 'center', paddingHorizontal: 16, borderRadius: 19 },
  optionText: { fontSize: 14, lineHeight: 20 },
  switch: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16 },
  switchLabel: { flex: 1, fontSize: 15, lineHeight: 21 },
})
