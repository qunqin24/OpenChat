import type { UINode } from './resolve'

/**
 * An answer's drawing (the catalogue's `svg` and the shapes in it), made safe
 * and complete for either app to draw: numbers that are numbers, paths that
 * are only path commands, colours that are the theme's or plain ones. What
 * does not pass is left out, so nothing the model wrote reaches an attribute
 * that could load or run something, and a value worked out as NaN costs one
 * shape rather than the drawing.
 */
export interface Shape {
  key: string
  type: 'g' | 'line' | 'rect' | 'circle' | 'ellipse' | 'path' | 'polyline' | 'polygon' | 'text'
  /** The attributes, by React's names; colours already the app's. */
  attributes: Record<string, string | number>
  text?: string
  children: Shape[]
}

/** The names a drawing may give its colours, for the app to give theirs. */
export type Paint =
  | 'text' | 'muted' | 'line' | 'surface' | 'background' | 'info' | 'success' | 'warning' | 'danger'
  | 'series1' | 'series2' | 'series3' | 'series4' | 'series5' | 'series6'

const PAINTS = new Set<string>([
  'text', 'muted', 'line', 'surface', 'background', 'info', 'success', 'warning', 'danger',
  'series1', 'series2', 'series3', 'series4', 'series5', 'series6',
] satisfies Paint[])

/** The attributes that are numbers, by shape; the ones marked must be there. */
const NUMBERS: Record<string, { required: string[]; optional: string[] }> = {
  g: { required: [], optional: [] },
  line: { required: ['x1', 'y1', 'x2', 'y2'], optional: [] },
  rect: { required: ['width', 'height'], optional: ['x', 'y', 'rx'] },
  circle: { required: ['r'], optional: ['cx', 'cy'] },
  ellipse: { required: ['rx', 'ry'], optional: ['cx', 'cy'] },
  path: { required: [], optional: [] },
  polyline: { required: [], optional: [] },
  polygon: { required: [], optional: [] },
  text: { required: [], optional: ['x', 'y', 'fontSize'] },
}
const SIZES = new Set(['width', 'height', 'r', 'rx', 'ry', 'strokeWidth', 'fontSize'])
const NUMERIC = ['strokeWidth', 'opacity', 'fillOpacity', 'strokeOpacity']

const NUMBER = String.raw`[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?`
const PATH = /^\s*[Mm][\sMLHVCSQTAZmlhvcsqtaz\d.,+\-eE]*$/
const POINTS = new RegExp(`^\\s*${NUMBER}(?:[\\s,]+${NUMBER})*\\s*$`, 'i')
const TRANSFORM = new RegExp(`^(?:\\s*(?:translate|rotate|scale|skewX|skewY|matrix)\\(\\s*${NUMBER}(?:[\\s,]+${NUMBER})*\\s*\\)[\\s,]*)+$`, 'i')
const COLOUR = /^(?:#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})|(?:rgb|hsl)a?\([\d\s.,%/]+\)|[a-z]{3,20})$/i

export function viewBoxOf(value: unknown): { x: number; y: number; width: number; height: number } | null {
  const numbers = String(value).trim().split(/[\s,]+/).map(Number)
  const [x, y, width, height] = numbers
  if (numbers.length !== 4 || !numbers.every(Number.isFinite) || width! <= 0 || height! <= 0) return null
  return { x: x!, y: y!, width: width!, height: height! }
}

export function shapesOf(nodes: UINode[], paint: (name: Paint) => string): Shape[] {
  return nodes.flatMap((node) => {
    const shape = shapeOf(node, paint)
    return shape ? [shape] : []
  })
}

function shapeOf({ key, component, props }: UINode, paint: (name: Paint) => string): Shape | null {
  const numbers = NUMBERS[component]
  if (!numbers) return null
  const type = component as Shape['type']
  const attributes: Shape['attributes'] = {}

  for (const name of [...numbers.required, ...numbers.optional, ...NUMERIC]) {
    const value = numeric(props[name])
    if (value !== null && !(SIZES.has(name) && value < 0)) attributes[name] = value
    else if (numbers.required.includes(name)) return null
  }
  if (type === 'path') {
    if (!PATH.test(String(props.d))) return null
    attributes.d = String(props.d)
  }
  if (type === 'polyline' || type === 'polygon') {
    if (!POINTS.test(String(props.points))) return null
    attributes.points = String(props.points)
  }
  if (typeof props.transform === 'string' && TRANSFORM.test(props.transform)) attributes.transform = props.transform
  if (typeof props.strokeDasharray === 'string' && POINTS.test(props.strokeDasharray)) attributes.strokeDasharray = props.strokeDasharray
  for (const name of ['strokeLinecap', 'strokeLinejoin']) {
    const value = props[name]
    if (typeof value === 'string' && /^(?:butt|round|square|miter|bevel)$/.test(value)) attributes[name] = value
  }
  for (const name of ['fill', 'stroke']) {
    const value = colour(props[name], paint)
    if (value !== null) attributes[name] = value
  }
  // SVG paints what is not told otherwise black, which a dark page swallows.
  if (type === 'line') attributes.stroke ??= paint('text')
  else if (type === 'polyline') {
    attributes.fill ??= 'none'
    attributes.stroke ??= paint('text')
  }
  if (type !== 'text') return { key, type, attributes, children: type === 'g' ? shapesOf((props.children as UINode[] | undefined) ?? [], paint) : [] }

  attributes.fontSize ??= 14
  if (props.textAnchor === 'middle' || props.textAnchor === 'end') attributes.textAnchor = props.textAnchor
  attributes.fontWeight = String(props.fontWeight ?? '400')
  return { key, type, attributes, text: String(props.text ?? ''), children: [] }
}

function numeric(value: unknown): number | null {
  if (typeof value !== 'string' || value.trim() === '') return null
  const number = Number(value.replace(/px$/, ''))
  return Number.isFinite(number) ? number : null
}

function colour(value: unknown, paint: (name: Paint) => string): string | null {
  if (typeof value !== 'string') return null
  const name = value.trim()
  if (name === 'none' || name === 'transparent') return 'none'
  if (PAINTS.has(name)) return paint(name as Paint)
  if (/^currentcolor$/i.test(name)) return paint('text')
  return COLOUR.test(name) ? name : null
}
