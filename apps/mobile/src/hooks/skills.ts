import { OpenChatError, type SkillFile, type components } from '@openchat/api-client'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { cacheDirectory, createUploadTask, downloadAsync, FileSystemUploadType } from 'expo-file-system/legacy'
import * as Sharing from 'expo-sharing'
import { useTranslation } from 'react-i18next'

import { queryKeys } from '@openchat/chat-core/query-keys'
import { skillErrorText } from '@openchat/chat-core/skills'

import { serverUrl } from '@/config'
import { api, unwrap } from '@/lib/api'
import i18n from '@/lib/i18n'
import { currentToken } from '@/lib/token'

/**
 * The person's own skills, as the web's hooks/use-skills.ts for the `me`
 * scope. A skill is their own words: none of it is kept on the device.
 */

/** The largest file an import takes, as the server has it. */
const MAX_IMPORT_BYTES = 8 << 20

export function useMySkills() {
  return useQuery({
    queryKey: queryKeys.skills.list(),
    queryFn: async ({ signal }) => unwrap(await api.GET('/me/skills', { signal })),
  })
}

/** What the composer's picker offers: the skills this conversation can open, or what a new one would list. */
export function useAvailableSkills(conversationId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: [...queryKeys.skills.all, 'available', conversationId ?? ''],
    enabled,
    queryFn: async ({ signal }) =>
      unwrap(await api.GET('/me/skills/available', { params: { query: conversationId ? { conversationId } : {} }, signal })).items,
  })
}

/** One skill with its files; nothing is fetched while id is null. */
export function useSkill(id: string | null) {
  return useQuery({
    queryKey: queryKeys.skills.detail(id ?? ''),
    enabled: id !== null,
    queryFn: async ({ signal }) => unwrap(await api.GET('/me/skills/{skillId}', { params: { path: { skillId: id ?? '' } }, signal })),
  })
}

/** A skill's kept versions, newest first. */
export function useSkillVersions(id: string | null) {
  return useQuery({
    queryKey: [...queryKeys.skills.all, 'versions', id ?? ''],
    enabled: id !== null,
    queryFn: async ({ signal }) =>
      unwrap(await api.GET('/me/skills/{skillId}/versions', { params: { path: { skillId: id ?? '' } }, signal })).items,
  })
}

/** One kept version's files, fetched when asked for. */
export async function fetchSkillVersion(id: string, versionId: string) {
  return unwrap(await api.GET('/me/skills/{skillId}/versions/{versionId}', { params: { path: { skillId: id, versionId } } }))
}

function useRefresh() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: queryKeys.skills.all })
}

/** Creates a skill (id null) or saves a new version of one. */
export function useSaveSkill() {
  const refresh = useRefresh()
  return useMutation({
    meta: { silent: true },
    mutationFn: async ({ id, files }: { id: string | null; files: SkillFile[] }) => {
      const body = { files }
      return id === null
        ? unwrap(await api.POST('/me/skills', { body }))
        : unwrap(await api.PUT('/me/skills/{skillId}', { params: { path: { skillId: id } }, body }))
    },
    onSuccess: refresh,
  })
}

export function useSetSkillEnabled() {
  const refresh = useRefresh()
  return useMutation({
    meta: { silent: true },
    mutationFn: async ({ id, enabled }: { id: string; enabled: boolean }) =>
      unwrap(await api.PATCH('/me/skills/{skillId}', { params: { path: { skillId: id } }, body: { enabled } })),
    onSettled: refresh,
  })
}

export function useDeleteSkill() {
  const refresh = useRefresh()
  return useMutation({
    meta: { silent: true },
    mutationFn: async (id: string) => unwrap(await api.DELETE('/me/skills/{skillId}', { params: { path: { skillId: id } } })),
    onSuccess: refresh,
  })
}

const headers = (): Record<string, string> => ({ Authorization: `Bearer ${currentToken() ?? ''}`, 'Accept-Language': i18n.language })

/** Imports the skills in a SKILL.md, a .zip or a .skill file picked on the device. */
export function useImportSkills() {
  const refresh = useRefresh()
  return useMutation({
    meta: { silent: true },
    mutationFn: async (file: { uri: string; name: string; size?: number }) => {
      if ((file.size ?? 0) > MAX_IMPORT_BYTES) throw new OpenChatError(413, { code: 'file_too_large', message: 'file too large' })
      // The file is the body as it is, so it goes from disk rather than through the typed client.
      const result = await createUploadTask(`${serverUrl}/api/v1/me/skills/import?filename=${encodeURIComponent(file.name)}`, file.uri, {
        httpMethod: 'POST',
        uploadType: FileSystemUploadType.BINARY_CONTENT,
        headers: { ...headers(), 'Content-Type': 'application/octet-stream' },
      }).uploadAsync()
      if (!result) throw new Error('import cancelled')
      let body: unknown
      try {
        body = JSON.parse(result.body)
      } catch {
        body = undefined
      }
      if (result.status !== 200 || !body) {
        throw new OpenChatError(result.status, (body as components['schemas']['Error'] | undefined) ?? { code: 'unknown_error', message: '' })
      }
      return body as components['schemas']['SkillImportResult']
    },
    onSuccess: refresh,
  })
}

/** Fetches a skill as a ZIP and hands it to the system's share sheet. */
export async function exportSkill(id: string, name: string) {
  const target = `${cacheDirectory}${name.replace(/[^\w.-]+/g, '_') || 'skill'}.zip`
  const { uri, status } = await downloadAsync(`${serverUrl}/api/v1/me/skills/${encodeURIComponent(id)}/export`, target, { headers: headers() })
  if (status !== 200) throw new Error(`export ${status}`)
  await Sharing.shareAsync(uri, { mimeType: 'application/zip', dialogTitle: `${name}.zip` })
}

/** The words for a failed write of a skill. */
export function useSkillErrorText() {
  const { t } = useTranslation()
  return (error: unknown) => skillErrorText(t, error)
}
