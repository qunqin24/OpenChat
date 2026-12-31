import { Minus, Plus } from 'lucide-react'
import { useContext, useId, useState, type CSSProperties, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { finite, fit, rangeOf, showsAll, withUnit } from '@openchat/chat-core/genui/controls'
import type { Option } from '@openchat/chat-core/genui/resolve'
import { cn } from '@/lib/utils'
import { ToggleSwitch } from '../ToggleSwitch'
import { ChoicesContext } from './choices-context'
import { CARD_ICONS } from './icons'

/**
 * The controls of an answer's interface. Each shows the value the answer's
 * script gives it and hands back the one the reader chose; the script decides
 * what comes of it (chat-core's genui/runtime).
 */
type Props = Record<string, unknown>
const str = (value: unknown) => (typeof value === 'string' ? value : '')
const change = (props: Props, value: unknown) => (props.onChange as (value: unknown) => void)(value)

export function ButtonControl(p: Props) {
  // One that sends a message is off when the page takes none: while an answer
  // is being written, and once the conversation has moved on.
  const { pick } = useContext(ChoicesContext)
  const Icon = CARD_ICONS[str(p.icon)]
  return (
    <button
      type="button"
      className={cn('n-ui-button', `is-${str(p.variant)}`)}
      disabled={p.disabled === true || (p.sends === true && !pick)}
      onClick={() => (p.onClick as () => void)()}
    >
      {Icon && <Icon aria-hidden="true" />}
      <span>{str(p.label)}</span>
    </button>
  )
}

/** A label over its control, with the value it stands at on the right. */
function Field({ id, label, value, children }: { id: string; label: string; value?: string; children: ReactNode }) {
  return (
    <div className="n-ui-field">
      {(label || value) && (
        <div className="n-ui-field-head">
          <label htmlFor={id}>{label}</label>
          {value && <output htmlFor={id}>{value}</output>}
        </div>
      )}
      {children}
    </div>
  )
}

export function SliderControl(p: Props) {
  const id = useId()
  const range = rangeOf(p)
  const value = Math.min(range.max, Math.max(range.min, finite(p.value) ?? range.min))
  const shown = withUnit(finite(p.value) ?? range.min, str(p.unit))
  return (
    <Field id={id} label={str(p.label)} value={shown}>
      <input
        id={id}
        type="range"
        className="n-ui-slider"
        {...range}
        value={value}
        aria-label={str(p.label) || undefined}
        aria-valuetext={shown}
        style={{ '--n-ui-at': `${((value - range.min) / (range.max - range.min)) * 100}%` } as CSSProperties}
        onChange={(event) => change(p, fit(Number(event.target.value), range))}
      />
    </Field>
  )
}

export function NumberControl(p: Props) {
  const { t } = useTranslation()
  const id = useId()
  // What is being typed, which need not be a number yet ("", "-", "1.").
  const [draft, setDraft] = useState<string | null>(null)
  const value = finite(p.value) ?? 0
  const min = finite(p.min)
  const max = finite(p.max)
  const step = finite(p.step) || 1
  const nudge = (by: number) => {
    setDraft(null)
    change(p, fit(value + by, { min, max, step: Math.min(step, 1) === step ? step : undefined }))
  }
  return (
    <Field id={id} label={str(p.label)}>
      <div className="n-ui-number">
        <button type="button" aria-label={t('chat.genui.decrease')} disabled={min !== undefined && value <= min} onClick={() => nudge(-step)}>
          <Minus aria-hidden="true" />
        </button>
        <input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          aria-label={str(p.label) || undefined}
          value={draft ?? String(value)}
          onChange={(event) => {
            const typed = event.target.value.replace(',', '.')
            setDraft(typed)
            const number = Number(typed)
            if (typed.trim() !== '' && Number.isFinite(number)) change(p, fit(number, { min, max }))
          }}
          onBlur={() => setDraft(null)}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
            event.preventDefault()
            nudge(event.key === 'ArrowUp' ? step : -step)
          }}
        />
        {str(p.unit) && <span className="n-ui-number-unit">{str(p.unit)}</span>}
        <button type="button" aria-label={t('chat.genui.increase')} disabled={max !== undefined && value >= max} onClick={() => nudge(step)}>
          <Plus aria-hidden="true" />
        </button>
      </div>
    </Field>
  )
}

export function TextControl(p: Props) {
  const id = useId()
  const shared = {
    id,
    className: 'n-ui-input',
    value: str(p.value),
    placeholder: str(p.placeholder) || undefined,
    'aria-label': str(p.label) || str(p.placeholder) || undefined,
  }
  return (
    <Field id={id} label={str(p.label)}>
      {p.multiline === true ? (
        <textarea {...shared} rows={3} onChange={(event) => change(p, event.target.value)} />
      ) : (
        <input {...shared} type="text" autoComplete="off" onChange={(event) => change(p, event.target.value)} />
      )}
    </Field>
  )
}

export function SelectControl(p: Props) {
  const id = useId()
  const options = (p.options as Option[] | undefined) ?? []
  const chosen = options.findIndex((option) => option.value === p.value)
  const label = str(p.label)
  if (showsAll(options)) {
    return (
      <fieldset className="n-ui-field">
        {label && <legend className="n-ui-field-head">{label}</legend>}
        <div className="n-ui-options" role="radiogroup" aria-label={label || undefined}>
          {options.map((option, i) => (
            <label key={i} className={cn('n-ui-option', i === chosen && 'is-selected')}>
              <input type="radio" name={id} checked={i === chosen} onChange={() => change(p, option.value)} />
              <span>{option.label}</span>
            </label>
          ))}
        </div>
      </fieldset>
    )
  }
  return (
    <Field id={id} label={label}>
      <select id={id} className="n-ui-input" value={chosen} aria-label={label || undefined} onChange={(event) => change(p, options[Number(event.target.value)]?.value)}>
        {chosen < 0 && <option value={-1} />}
        {options.map((option, i) => (
          <option key={i} value={i}>
            {option.label}
          </option>
        ))}
      </select>
    </Field>
  )
}

export function SwitchControl(p: Props) {
  const id = useId()
  return (
    <div className="n-ui-switch">
      <label htmlFor={id}>{str(p.label)}</label>
      <ToggleSwitch id={id} checked={p.checked === true} onCheckedChange={(checked) => change(p, checked)} />
    </div>
  )
}

export function ProgressBar(p: Props) {
  const max = finite(p.max) || 100
  const share = Math.min(100, Math.max(0, ((finite(p.value) ?? 0) / max) * 100))
  const label = str(p.label)
  return (
    <div className={cn('n-ui-meter', `is-${str(p.tone)}`)}>
      <div className="n-ui-field-head">
        <span>{label}</span>
        <output>{Math.round(share)}%</output>
      </div>
      <div className="n-ui-progress-track" role="progressbar" aria-label={label || undefined} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share)}>
        <span className="n-ui-progress-fill" style={{ width: `${share}%` }} />
      </div>
    </div>
  )
}
