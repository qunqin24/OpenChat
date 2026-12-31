// The chat interface's colours (apps/web/src/styles/chat-theme.css and, for
// the sign-in fields, auth.css), so the app reads as the same product.

export const light = {
  bg: '#ffffff',
  panel: '#f4f4f4',
  /** The conversation list's ground: what floats on it, and the page beside it, are lighter. */
  drawer: '#f5f5f5',
  card: '#ffffff',
  text: '#171717',
  text2: '#686868',
  text3: '#8e8e8e',
  line: 'rgba(0,0,0,0.08)',
  accent: '#171717',
  accentFg: '#ffffff',
  field: '#f3f3f3',
  /** Under a finger, and a control's empty track. */
  press: '#ececec',
  track: '#e2e2e2',
  /** A group set into a sheet. */
  well: '#f5f5f5',
  fieldFocus: 'rgba(26,26,26,0.22)',
  errInk: '#c0262d',
  errFill: 'rgba(239,68,68,0.08)',
  wait: '#e0a100',
  /** The user's bubble, a code block, a card: a step off the page. */
  bubble: '#f5f5f5',
  code: '#f6f6f6',
  link: '#1a1a1a',
  overlay: 'rgba(0,0,0,0.28)',
  selection: 'rgba(37,99,235,0.2)',
  /**
   * Elevation (the web's --n-shadow-card): a hairline ring, a shadow where the
   * thing meets the page, and a wider one drawn in so it does not spread as a
   * haze. `raised` for what floats over a page, `lifted` for a menu.
   */
  raised: '0 0 0 0.5px rgba(0,0,0,0.09), 0 1px 2px rgba(0,0,0,0.04), 0 10px 24px -10px rgba(0,0,0,0.16)',
  lifted: '0 0 0 0.5px rgba(0,0,0,0.07), 0 2px 6px rgba(0,0,0,0.05), 0 24px 48px -14px rgba(0,0,0,0.26)',
  /** A chart's series, in order (the web's --n-chart-1…10). */
  chart: ['#4f9bfa', '#6cc57f', '#ee8b57', '#f2c94c', '#a78bfa', '#f472b6', '#2dd4bf', '#94a3b8', '#a3e635', '#fb7185'],
  /** A sub-agent's colour, fixed by its id (chat-core `colorOf`; the web's --n-agent-1…8). */
  agents: ['#3d6df2', '#e5484d', '#12a58a', '#8e4ef0', '#e08a1e', '#d6409f', '#0b93c4', '#6a9a1f'],
  info: '#2563eb',
  success: '#16a34a',
  warning: '#b45309',
}

export type Colors = typeof light

export const dark: Colors = {
  bg: '#141414',
  panel: '#262626',
  drawer: '#090909',
  card: '#212121',
  text: '#f2f2f2',
  text2: '#a3a3a3',
  text3: '#7f7f7f',
  line: 'rgba(255,255,255,0.1)',
  accent: '#f2f2f2',
  accentFg: '#111111',
  field: '#2a2a2a',
  press: '#2c2c2c',
  track: '#3a3a3a',
  well: '#2b2b2b',
  fieldFocus: 'rgba(245,245,245,0.22)',
  errInk: '#ff8a80',
  errFill: 'rgba(239,68,68,0.12)',
  wait: '#e0a100',
  bubble: '#242424',
  code: '#1e1e1e',
  link: '#f5f5f5',
  overlay: 'rgba(0,0,0,0.55)',
  selection: 'rgba(96,165,250,0.32)',
  raised: '0 0 0 0.5px rgba(255,255,255,0.13), 0 10px 24px -10px rgba(0,0,0,0.7)',
  lifted: '0 0 0 0.5px rgba(255,255,255,0.15), 0 24px 48px -12px rgba(0,0,0,0.8)',
  chart: ['#60a5fa', '#74d68a', '#f59e6b', '#f5d061', '#b69cff', '#f78bc6', '#3ee0c9', '#a8b4c4', '#b5ec4f', '#fd8a9b'],
  agents: ['#6b8ff7', '#f06a6e', '#2cc4a5', '#a77bf5', '#f0a443', '#e56bb7', '#39b2e0', '#8fbf3f'],
  info: '#60a5fa',
  success: '#4ade80',
  warning: '#fbbf24',
}
