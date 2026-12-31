import catalog from './genui-catalog.gen.json'

/**
 * The generative UI component catalogue: which components a model may write in
 * an answer, and what each one's parameters accept.
 *
 * Generated from api/genui-catalog.json, the same file the server builds the
 * model's instructions from, so what the model is told and what the page will
 * draw are one list.
 */
export type GenUIParamType =
  | 'string'
  | 'markdown'
  | 'integer'
  | 'number'
  | 'boolean'
  | 'enum'
  /** One of the catalogue's icons. */
  | 'icon'
  | 'strings'
  | 'numbers'
  | 'cells'
  | 'pairs'
  /** A string, a number or a boolean: whatever a control's value is. */
  | 'scalar'
  /** A Select's options: plain values, or { value, label }. */
  | 'options'
  /** A function the interface calls when the reader does something. */
  | 'action'
  | 'node'
  | 'nodes'

export interface GenUIParam {
  name: string
  type: GenUIParamType
  required?: boolean
  values?: string[]
  of?: string[]
  min?: number
  max?: number
  default?: string | number | boolean
  /** No longer offered to the model; still read where a transcript gave it. */
  retired?: boolean
}

export interface GenUIComponent {
  name: string
  description: string
  params: GenUIParam[]
  /** The parameter that what is written between its tags fills. */
  content?: string
  /** Described to the model by another component (svg's shapes), and used only inside it. */
  hidden?: boolean
  /** No longer offered to the model; still drawn where a transcript used it. */
  retired?: boolean
}

export interface GenUICatalog {
  version: number
  /** The names of the icons a component may carry. */
  icons: string[]
  components: GenUIComponent[]
}

export const genuiCatalog = catalog as GenUICatalog
