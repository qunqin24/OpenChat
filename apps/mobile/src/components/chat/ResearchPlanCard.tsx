import { Check, CircleDashed, Telescope, X } from 'lucide-react-native'
import { useEffect, useEffectEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native'
import Svg, { Circle } from 'react-native-svg'

import { PLAN_COUNTDOWN_SECONDS, planSecondsLeft, type PlanDecision, type ResearchPlan } from '@openchat/chat-core/research-plan'

import { Press } from '@/components/Press'
import { useColors } from '@/theme'

export type PlanState = 'pending' | PlanDecision | 'skipped'

/** What the transcript offers its plan cards: the one waiting, and what to do with it. */
export interface PlanActions {
  callId: string | null
  busy: boolean
  /** The plan the composer is writing changes to. */
  editing: string | null
  onStart: (callId: string) => void
  onCancel: (callId: string) => void
  onEdit: (callId: string, title: string) => void
}

/**
 * A deep research's plan, in the reply that put it (the web's
 * ResearchPlanCard): the title, a line per step, then edit, cancel and start.
 * Start counts down from a minute and starts the research by itself at the
 * end, unless the person is writing changes; decided, the card stays as the
 * record of the plan and says what became of it.
 */
export function ResearchPlanCard({
  plan,
  state,
  writtenAt,
  busy,
  editing,
  onStart,
  onCancel,
  onEdit,
}: {
  plan: ResearchPlan
  state: PlanState
  /** When the reply that put the plan was written: the countdown runs from it. */
  writtenAt: string
  busy?: boolean
  editing?: boolean
  onStart?: () => void
  onCancel?: () => void
  onEdit?: () => void
}) {
  const { t } = useTranslation()
  const colors = useColors()
  const pending = state === 'pending'
  const left = useCountdown(writtenAt, pending && !editing && !busy, onStart)

  return (
    <View style={[styles.card, { borderColor: colors.line, backgroundColor: colors.card }]} accessibilityLabel={t('chat.research.plan')}>
      <Text style={[styles.title, { color: colors.text }]} accessibilityRole="header" selectable>
        {plan.title}
      </Text>
      <View style={styles.steps}>
        {plan.steps.map((step, i) => (
          <View key={i} style={styles.step}>
            <View style={styles.dot}>
              <CircleDashed size={15} color={colors.text3} />
            </View>
            <Text style={[styles.stepText, { color: pending ? colors.text : colors.text2 }]} selectable>
              {step}
            </Text>
          </View>
        ))}
      </View>
      {pending ? (
        <View style={styles.actions}>
          <PlanButton label={t('chat.research.edit')} disabled={busy} onPress={onEdit} />
          <View style={styles.space} />
          <PlanButton label={t('chat.research.cancel')} disabled={busy} onPress={onCancel} />
          <Press
            style={[styles.button, styles.primary, { backgroundColor: colors.accent }, busy && styles.disabled]}
            disabled={busy}
            onPress={onStart}
            accessibilityRole="button"
            accessibilityState={{ disabled: busy }}
            accessibilityHint={left > 0 ? t('chat.research.starts-in', { count: left }) : undefined}
          >
            <Text style={[styles.buttonText, { color: colors.accentFg }]}>{t('chat.research.start')}</Text>
            {left > 0 ? <Ring left={left} color={colors.accentFg} /> : null}
          </Press>
        </View>
      ) : (
        <View style={[styles.status, { borderTopColor: colors.line }]}>
          {state === 'started' ? <Telescope size={15} color={colors.text3} /> : state === 'revised' ? <Check size={15} color={colors.text3} /> : null}
          <Text style={[styles.statusText, { color: colors.text3 }]}>{t(`chat.research.${state}`)}</Text>
        </View>
      )}
    </View>
  )
}

function PlanButton({ label, disabled, onPress }: { label: string; disabled?: boolean; onPress?: () => void }) {
  const colors = useColors()
  return (
    <Press
      style={[styles.button, { backgroundColor: colors.field }, disabled && styles.disabled]}
      disabled={disabled}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
    >
      <Text style={[styles.buttonText, { color: colors.text }]}>{label}</Text>
    </Press>
  )
}

/** What is left of the minute, as a ring running out round the number. */
function Ring({ left, color }: { left: number; color: string }) {
  const around = 2 * Math.PI * 10.5
  return (
    <View style={styles.ring}>
      <Svg width={24} height={24} viewBox="0 0 24 24" style={styles.ringArc}>
        <Circle cx={12} cy={12} r={10.5} stroke={color} strokeWidth={1.5} fill="none" strokeDasharray={[(around * left) / PLAN_COUNTDOWN_SECONDS, around]} />
      </Svg>
      <Text style={[styles.ringText, { color }]}>{left}</Text>
    </View>
  )
}

/**
 * Seconds left of the plan's countdown, ticking while `running`. Reaching zero
 * while it ticked in front of the reader starts the research; one that ran out
 * while the app was away starts nothing by itself.
 */
function useCountdown(writtenAt: string, running: boolean, onDone?: () => void): number {
  const [now, setNow] = useState(() => Date.now())
  const done = useEffectEvent(() => onDone?.())
  useEffect(() => {
    if (!running || planSecondsLeft(writtenAt, Date.now()) === 0) return
    let last = Date.now()
    const tick = () => {
      const at = Date.now()
      // Timers stop with the app in the background: a long gap means the reader was away.
      const away = at - last > 3000 || AppState.currentState !== 'active'
      last = at
      setNow(at)
      if (planSecondsLeft(writtenAt, at) === 0) {
        clearInterval(timer)
        if (!away) done()
      }
    }
    const first = setTimeout(() => setNow(Date.now()), 0)
    const timer = setInterval(tick, 1000)
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [writtenAt, running])
  return running ? Math.min(PLAN_COUNTDOWN_SECONDS, planSecondsLeft(writtenAt, now)) : 0
}

/** Over the message box while what to change in a plan is being written; the cross goes back to a plain message. */
export function PlanRevising({ title, onStop }: { title: string; onStop: () => void }) {
  const { t } = useTranslation()
  const colors = useColors()
  return (
    <View style={[styles.revising, { backgroundColor: colors.card, borderColor: colors.line }]}>
      <Telescope size={15} color={colors.text3} />
      <View style={styles.revisingBody}>
        <Text style={[styles.revisingLabel, { color: colors.text3 }]} numberOfLines={1}>
          {t('chat.research.token')} · {title}
        </Text>
        <Text style={[styles.revisingHint, { color: colors.text2 }]} numberOfLines={2}>
          {t('chat.research.revise-placeholder')}
        </Text>
      </View>
      <Pressable hitSlop={14} onPress={onStop} accessibilityRole="button" accessibilityLabel={t('chat.research.revise-stop')}>
        <X size={16} color={colors.text3} />
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  card: { borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, padding: 16, gap: 14 },
  title: { fontSize: 17, lineHeight: 25, fontWeight: '600' },
  steps: { gap: 10 },
  step: { flexDirection: 'row', gap: 10 },
  dot: { height: 22, justifyContent: 'center' },
  stepText: { flex: 1, fontSize: 15, lineHeight: 22 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  space: { flexGrow: 1 },
  button: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 44, paddingHorizontal: 16, borderRadius: 22 },
  primary: { paddingRight: 12, minWidth: 92 },
  buttonText: { fontSize: 14, fontWeight: '500' },
  disabled: { opacity: 0.45 },
  ring: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  ringArc: { position: 'absolute', transform: [{ rotate: '-90deg' }] },
  ringText: { fontSize: 10, fontVariant: ['tabular-nums'] },
  status: { flexDirection: 'row', alignItems: 'center', gap: 8, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12 },
  statusText: { fontSize: 13 },
  revising: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  revisingBody: { flex: 1, gap: 2 },
  revisingLabel: { fontSize: 12 },
  revisingHint: { fontSize: 13, lineHeight: 18 },
})
