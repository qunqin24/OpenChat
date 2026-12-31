import type { FoundImage } from '@openchat/api-client'
import { useQuery } from '@tanstack/react-query'
import { createContext, useContext, useState } from 'react'
import { Image, type ImageStyle, type StyleProp } from 'react-native'

import { isHttpUrl } from '@openchat/chat-core/urls'

import { serverUrl } from '@/config'
import { pictureHeaders } from '@/lib/picture-share'
import { PictureViewer, type ViewerItem } from '../PictureViewer'

// Pictures in an answer's interface blocks, as the web's genui/found-image.ts
// and image-source.ts: an address goes through the server (for this
// conversation only); a description is found by the server's image search.

const API = `${serverUrl}/api/v1`

/** Turns a picture's address into the server's proxy for it; none outside a conversation. */
export const ImageSource = createContext<(src: string) => string | null>(() => null)

export function proxiedImages(conversationId: string) {
  return (src: string) =>
    isHttpUrl(src) ? `${API}/conversations/${encodeURIComponent(conversationId)}/images?url=${encodeURIComponent(src)}` : null
}

export interface ShownPicture {
  uri: string
  found: FoundImage | null
}

/** Retries for a search the server could not do yet (503), spaced out. */
const SEARCH_RETRIES = [4_000, 12_000, 30_000]

class SearchError extends Error {
  constructor(readonly status: number) {
    super(`image search ${status}`)
  }
}

/** The picture for `image` - an address, or words describing one - and whether looking is over. */
export function usePicture(image: string): { picture: ShownPicture | null; settled: boolean } {
  const resolve = useContext(ImageSource)
  const value = image.trim()
  const address = /^https?:\/\//i.test(value)
  const searchable = !address && value !== '' && !/^[a-z][a-z0-9+.-]*:/i.test(value)
  const found = useQuery({
    queryKey: ['found-image', value.toLowerCase()],
    queryFn: async ({ signal }) => {
      const response = await fetch(`${API}/images/search?q=${encodeURIComponent(value)}`, { signal, headers: pictureHeaders(API + '/') })
      if (response.status === 404) return null
      if (!response.ok) throw new SearchError(response.status)
      return (await response.json()) as FoundImage
    },
    enabled: searchable,
    staleTime: Infinity,
    retry: (failures, error) => failures < SEARCH_RETRIES.length && !(error instanceof SearchError && error.status !== 503),
    retryDelay: (failures) => SEARCH_RETRIES[Math.min(failures, SEARCH_RETRIES.length) - 1] ?? 0,
  })
  if (address) {
    const uri = resolve(value)
    return { picture: uri ? { uri, found: null } : null, settled: true }
  }
  const image_ = found.data ?? null
  return {
    picture: image_ ? { uri: `${API}/pictures/${encodeURIComponent(image_.id)}`, found: image_ } : null,
    settled: !searchable || found.isSuccess || found.isError,
  }
}

/** Who made a found picture and under what licence. */
export const credit = (image: FoundImage | null) => (image ? [image.creator, image.license].filter(Boolean).join(' · ') : '')

/** A picture from the server, carrying the session (the proxy and found pictures want it). */
export function Picture({ picture, style, onMissing, contain }: { picture: ShownPicture; style?: StyleProp<ImageStyle>; onMissing?: () => void; contain?: boolean }) {
  return (
    <Image
      source={{ uri: picture.uri, headers: pictureHeaders(picture.uri) }}
      style={style}
      resizeMode={contain ? 'contain' : 'cover'}
      onError={onMissing}
      accessibilityIgnoresInvertColors
    />
  )
}

/** A found or proxied picture as the viewer takes it: its credit after its title, its source page a tap away. */
export const viewerItem = (picture: ShownPicture, title: string, link?: string): ViewerItem => ({
  uri: picture.uri,
  title: [title, credit(picture.found)].filter(Boolean).join(' · '),
  link: picture.found?.landingUrl ?? link,
})

/** Pictures full screen (PictureViewer): one, or several to swipe between from the one at `at`. */
export function useViewer() {
  const [open, setOpen] = useState<{ items: ViewerItem[]; at: number } | null>(null)
  const viewer = open ? <PictureViewer items={open.items} start={open.at} onClose={() => setOpen(null)} /> : null
  return {
    viewer,
    show: (picture: ShownPicture, title: string, link?: string) => setOpen({ items: [viewerItem(picture, title, link)], at: 0 }),
    showAll: (items: ViewerItem[], at = 0) => setOpen({ items, at }),
  }
}
