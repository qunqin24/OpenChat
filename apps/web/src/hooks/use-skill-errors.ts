import { useTranslation } from 'react-i18next'

import { skillErrorText } from '@openchat/chat-core/skills'

/** The words for a failed write of a skill (chat-core/skills.ts). */
export function useSkillErrorText() {
  const { t } = useTranslation()
  return (error: unknown) => skillErrorText(t, error)
}
