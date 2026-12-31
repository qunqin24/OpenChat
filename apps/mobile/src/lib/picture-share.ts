import { cacheDirectory, copyAsync, downloadAsync, moveAsync } from 'expo-file-system/legacy'
import * as Sharing from 'expo-sharing'

import { isHttpUrl } from '@openchat/chat-core/urls'

import { serverUrl } from '@/config'
import { api, unwrap } from './api'
import { currentToken } from './token'
import { cachePath, onServer } from './upload'

/** The session, for a picture served by our own server only: none of it goes to storage or another site. */
export function pictureHeaders(uri: string): Record<string, string> {
  const token = currentToken()
  return token && uri.startsWith(`${serverUrl}/`) ? { Authorization: `Bearer ${token}` } : {}
}

/**
 * Hands a picture to the system's share sheet, from which it is saved or sent.
 * One that is a file of the person's (`fileId`) is fetched whole, as it was
 * made; any other, from where it is drawn.
 */
export async function sharePicture({ uri, fileId }: { uri: string; fileId?: string }): Promise<void> {
  const source = fileId ? onServer(unwrap(await api.GET('/files/{fileId}/download', { params: { path: { fileId } } })).url) : uri
  const name = fileId ?? `picture-${Date.now()}`
  let file = source
  let type = 'image/jpeg'
  if (isHttpUrl(source)) {
    const loaded = await downloadAsync(source, cachePath(name, 'download'), {
      // A signed link is its own authorization.
      headers: fileId ? {} : pictureHeaders(source),
    })
    if (loaded.status < 200 || loaded.status >= 300) throw new Error(`picture ${loaded.status}`)
    type = /^image\/[\w.+-]+/.exec(loaded.headers['Content-Type'] ?? loaded.headers['content-type'] ?? '')?.[0] ?? type
    // Named for what it is: the apps offered go by the name.
    file = cachePath(name, `picture.${type.slice(6).replace('jpeg', 'jpg').replace('svg+xml', 'svg')}`)
    await moveAsync({ from: loaded.uri, to: file })
  } else if (!/^file:/i.test(source)) {
    file = `${cacheDirectory}${name}.jpg`
    await copyAsync({ from: source, to: file })
  }
  await Sharing.shareAsync(file, { mimeType: type })
}
