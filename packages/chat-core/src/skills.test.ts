import { OpenChatError } from '@openchat/api-client'
import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'

import { skillErrorText, skillFilePath, skillTemplate, sortSkillFiles } from './skills'

const t = ((key: string, values?: { detail?: string }) => (values?.detail ? `${key}:${values.detail}` : key)) as unknown as TFunction<'common'>
const failure = (code: string, message = 'why') => new OpenChatError(400, { code, message })

describe('skills', () => {
  it('words a refused save by its code', () => {
    expect(skillErrorText(t, failure('skill_limit'))).toBe('settings.skills.error.skill_limit')
    expect(skillErrorText(t, failure('skill_frontmatter', 'no name'))).toBe('settings.skills.error.format:no name')
    expect(skillErrorText(t, new Error('offline'))).toBe('settings.skills.error.failed')
  })

  it('puts SKILL.md first', () => {
    const files = [{ path: 'b.md', content: '' }, { path: 'SKILL.md', content: '' }, { path: 'a.md', content: '' }]
    expect(sortSkillFiles(files).map((f) => f.path)).toEqual(['SKILL.md', 'a.md', 'b.md'])
  })

  it('cleans a typed path and writes a template with its frontmatter', () => {
    expect(skillFilePath(' ./references/a.md ')).toBe('references/a.md')
    expect(skillTemplate('n', 'd', 'b')[0]!.content).toBe('---\nname: n\ndescription: d\n---\n\nb\n')
  })
})
