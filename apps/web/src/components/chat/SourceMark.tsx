import { useState } from 'react'

import { API_BASE_URL } from '@/lib/api'
import { siteName } from '@openchat/chat-core/urls'

/**
 * A source's mark: the site's icon, served through our own server (which
 * fetches and caches it, so the reader's browser asks no third party about
 * what the answer drew on), with the site's first letter on a neutral disc
 * until it arrives and wherever there is none.
 */
export function SourceMark({ url }: { url: string }) {
  const domain = siteName(url)
  const [failed, setFailed] = useState(false)
  const letter = domain.charAt(0).toUpperCase() || '·'
  return (
    <span className="n-activity-mark">
      {letter}
      {!failed && domain && (
        <img
          src={`${API_BASE_URL}/favicons/${encodeURIComponent(domain)}`}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          // The server answers a site without an icon with a 1×1 image (an
          // error status would be logged in the console for every source).
          onLoad={(e) => e.currentTarget.naturalWidth <= 1 && setFailed(true)}
        />
      )}
    </span>
  )
}
