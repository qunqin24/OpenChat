import { isOpenChatError, type SkillFile } from '@openchat/api-client'
import type { TFunction } from 'i18next'

import { saveRefusalText } from './memory-errors'

/** What both clients' skill editors share (docs/design/skills-plan.md). */

/**
 * The words for a failed write of a skill: a refusal by content moderation as
 * for the custom instructions, a format problem by its code (the server's own
 * sentence, which names the file or field, after it), or a generic failure.
 */
export function skillErrorText(t: TFunction<'common'>, error: unknown): string {
  const refusal = saveRefusalText(t, error)
  if (refusal) return refusal
  if (!isOpenChatError(error)) return t('settings.skills.error.failed')
  switch (error.code) {
    case 'skill_name_taken':
    case 'skill_limit':
    case 'personal_skills_off':
    case 'file_too_large':
      return t(`settings.skills.error.${error.code}`)
  }
  if (error.code.startsWith('skill_')) return t('settings.skills.error.format', { detail: error.message })
  return t('settings.skills.error.failed')
}

/** What a new skill starts as in the editor: the frontmatter it needs, and a body to replace. */
export function skillTemplate(name: string, description: string, body: string): SkillFile[] {
  return [{ path: 'SKILL.md', content: `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n` }]
}

/** SKILL.md first, then the rest by path. */
export function sortSkillFiles(files: SkillFile[]): SkillFile[] {
  return [...files].sort((a, b) => (a.path === 'SKILL.md' ? -1 : b.path === 'SKILL.md' ? 1 : a.path.localeCompare(b.path)))
}

/** A typed path as it is kept: trimmed, without a leading `./` or `/`. */
export function skillFilePath(typed: string): string {
  return typed.trim().replace(/^\.?\//, '')
}
