/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string
  /** "true" shows the TanStack Router/Query devtools buttons in dev. */
  readonly VITE_DEVTOOLS?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

declare module 'virtual:brand-icons' {
  export const icons: { slug: string; title: string; hex: string; page: number }[]
  export const pages: (() => Promise<Record<string, string>>)[]
}
