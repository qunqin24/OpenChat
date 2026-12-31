/** What an answer's controls work out, apart from how they are drawn (Slider, NumberInput, Select in the catalogue). */

export interface Range {
  min?: number
  max?: number
  step?: number
}

/** The nearest value the control may have: on a step from its start, within its range. */
export function fit(value: number, { min, max, step }: Range): number {
  let out = value
  if (step !== undefined && step > 0) {
    const from = min ?? 0
    // 0.1 + 0.2 and its like: as many decimals as the step and the start have.
    out = Number((from + Math.round((value - from) / step) * step).toFixed(Math.max(decimals(step), decimals(from))))
  }
  if (max !== undefined) out = Math.min(max, out)
  if (min !== undefined) out = Math.max(min, out)
  return out
}

/** A range that can be dragged, whatever the model gave. */
export function rangeOf(props: Record<string, unknown>): Required<Range> {
  const min = finite(props.min) ?? 0
  const max = finite(props.max) ?? 100
  const step = finite(props.step) ?? 1
  return { min, max: max > min ? max : min + 1, step: step > 0 ? step : 1 }
}

/** A value with its unit: "12 g", but "40%" and "21°C". */
export function withUnit(value: number | string, unit: string): string {
  if (unit === '') return String(value)
  return /^[%°‰]/.test(unit) ? `${value}${unit}` : `${value} ${unit}`
}

/** Few enough options, short enough, to show side by side. */
export function showsAll(options: { label: string }[]): boolean {
  return options.length <= 6 && options.reduce((sum, option) => sum + option.label.length, 0) <= 60
}

export const finite = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined)

function decimals(value: number) {
  const [, fraction = ''] = String(value).split('.')
  return Math.min(fraction.length, 10)
}
