/**
 * Whether a settings row is left by a search, as the web's SettingsDialog
 * narrows its tabs: its name holds what was typed, or one of its keywords does.
 */
export function matchesSetting(query: string, label: string, keywords: string): boolean {
  const needle = query.trim().toLocaleLowerCase()
  return !needle || label.toLocaleLowerCase().includes(needle) || keywords.toLocaleLowerCase().split(',').some((word) => word.trim().includes(needle))
}
