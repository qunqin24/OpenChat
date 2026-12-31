import { useState } from 'react'
import { Image, StyleSheet, Text, View } from 'react-native'

import { siteName } from '@openchat/chat-core/urls'

import { serverUrl } from '@/config'
import { currentToken } from '@/lib/token'
import { useColors } from '@/theme'

/**
 * A source's mark (the web's SourceMark): the site's icon, through our own
 * server - which fetches and caches it, so the phone asks no third party about
 * what the answer drew on - over the site's first letter, which stays where
 * there is no icon (the server answers those with a 1×1 picture).
 */
export function SourceMark({ url, size, ring }: { url: string; size: number; ring?: boolean }) {
  const colors = useColors()
  const domain = siteName(url)
  const [failed, setFailed] = useState(false)
  const token = currentToken()
  return (
    <View
      style={[
        styles.mark,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: colors.panel },
        ring && { borderWidth: 1.5, borderColor: colors.bg },
      ]}
    >
      <Text style={[styles.letter, { color: colors.text2, fontSize: size * 0.55 }]}>{domain.charAt(0).toUpperCase() || '·'}</Text>
      {!failed && domain ? (
        <Image
          source={{ uri: `${serverUrl}/api/v1/favicons/${encodeURIComponent(domain)}`, headers: token ? { Authorization: `Bearer ${token}` } : undefined }}
          style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg }]}
          onError={() => setFailed(true)}
          onLoad={(event) => {
            if (event.nativeEvent.source.width <= 1) setFailed(true)
          }}
        />
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  mark: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  letter: { fontWeight: '600' },
})
