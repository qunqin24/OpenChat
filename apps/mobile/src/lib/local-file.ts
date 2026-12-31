import { cacheDirectory, deleteAsync, downloadAsync, getInfoAsync, makeDirectoryAsync, moveAsync } from 'expo-file-system/legacy'

import { api, unwrap } from './api'
import { safeFilename } from './file-preview'
import { onServer } from './upload'

/** A file as a message or the library has it: enough to show and fetch it. */
export interface ServerFile {
  id: string
  filename: string
  contentType: string
  size: number
  /** While its message is on its way, the address on this device; else unused (signed links expire). */
  url?: string | null
}

/**
 * The file on this device, fetched once: a copy already here and whole is
 * used again, without the server. Kept under its own name, which is what a
 * share or another app shows.
 */
export function localFile(file: ServerFile): Promise<string> {
  // The preview and the words may ask at once: two downloads would write over each other.
  let running = fetching.get(file.id)
  if (!running) {
    running = fetchFile(file).finally(() => fetching.delete(file.id))
    fetching.set(file.id, running)
  }
  return running
}

const fetching = new Map<string, Promise<string>>()

async function fetchFile(file: ServerFile): Promise<string> {
  if (file.url && /^(file|content):/i.test(file.url)) return file.url
  const folder = `${cacheDirectory}files/${encodeURIComponent(file.id)}/`
  const target = `${folder}${encodeURIComponent(safeFilename(file.filename))}`
  const held = await getInfoAsync(target)
  if (held.exists && held.size === file.size) return target
  const link = unwrap(await api.GET('/files/{fileId}/download', { params: { path: { fileId: file.id } } }))
  await makeDirectoryAsync(folder, { intermediates: true })
  // Under another name until it is whole: half a file is never taken for one.
  const part = `${folder}part`
  const { status } = await downloadAsync(onServer(link.url), part)
  if (status < 200 || status >= 300) {
    await deleteAsync(part, { idempotent: true })
    throw new Error(`file ${status}`)
  }
  await deleteAsync(target, { idempotent: true })
  await moveAsync({ from: part, to: target })
  return target
}
