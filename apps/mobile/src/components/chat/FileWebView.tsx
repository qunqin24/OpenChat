import * as Crypto from 'expo-crypto'
import { EncodingType, getInfoAsync, readAsStringAsync } from 'expo-file-system/legacy'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, Linking, StyleSheet, Text, View } from 'react-native'
import { WebView, type WebViewMessageEvent } from 'react-native-webview'

import { isHttpUrl } from '@openchat/chat-core/urls'

import { pdfPage, wordPage, type PageMessage } from '@/lib/file-pages'
import { useColors } from '@/theme'
import { docxSources, pdfSources } from '@/vendor/file-views'

/** The file goes to the page in pieces of this many bytes. */
const PIECE = 512 * 1024
/** A page that says nothing for this long while loading is taken to have failed. */
const SILENCE_MS = 45_000
/** Somewhere that does not exist: a secure origin for the page that can reach nothing. */
const BASE = 'https://file.invalid/'

export type FileViewFailure = 'failed' | 'locked' | 'unavailable'

/**
 * A PDF or a Word file drawn as it looks (the web's PdfView and WordView), from
 * the copy on this device. The page has no network and no session, runs only
 * its own scripts (lib/file-pages.ts) and never navigates; a web link in the
 * file opens in the browser.
 */
export function FileWebView({ uri, kind, onFail }: { uri: string; kind: 'pdf' | 'word'; onFail: (why: FileViewFailure) => void }) {
  const { t } = useTranslation()
  const colors = useColors()
  const web = useRef<WebView<object>>(null)
  const [rendered, setRendered] = useState(false)
  const [at, setAt] = useState<{ n: number; total: number } | null>(null)
  const size = useRef(0)
  const silence = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const [nonce] = useState(() => Crypto.randomUUID().replace(/-/g, ''))
  const page = useMemo(() => {
    const look = { nonce, background: colors.bg }
    if (kind === 'pdf') {
      const sources = pdfSources()
      return sources ? { html: pdfPage(look, sources), assets: { ...sources.cmaps, ...sources.wasm } } : null
    }
    const sources = docxSources()
    return sources ? { html: wordPage(look, sources), assets: {} as Record<string, string> } : null
  }, [kind, nonce, colors.bg])
  const source = useMemo(() => (page ? { html: page.html, baseUrl: BASE } : undefined), [page])

  const fail = useRef(onFail)
  useEffect(() => {
    fail.current = onFail
  }, [onFail])
  const listen = () => {
    clearTimeout(silence.current)
    silence.current = setTimeout(() => fail.current('failed'), SILENCE_MS)
  }
  useEffect(() => {
    if (!page) fail.current('unavailable')
    else silence.current = setTimeout(() => fail.current('failed'), SILENCE_MS)
    return () => clearTimeout(silence.current)
  }, [page])

  const run = (code: string) => web.current?.injectJavaScript(`${code};true`)
  const send = async (from: number) => {
    try {
      if (from >= size.current) return run('window.__oc.done()')
      const piece = await readAsStringAsync(uri, { encoding: EncodingType.Base64, position: from, length: Math.min(PIECE, size.current - from) })
      // Base64 holds nothing that could end the string it sits in.
      run(`window.__oc.chunk("${piece}",${size.current})`)
    } catch {
      fail.current('failed')
    }
  }
  const onMessage = async (event: WebViewMessageEvent) => {
    let message: PageMessage
    try {
      message = JSON.parse(event.nativeEvent.data) as PageMessage
    } catch {
      return
    }
    if (!rendered) listen()
    if (message.type === 'ready') {
      const info = await getInfoAsync(uri).catch(() => null)
      if (!info?.exists || !info.size) return fail.current('failed')
      size.current = info.size
      void send(0)
    } else if (message.type === 'ack') void send(message.received)
    else if (message.type === 'asset') run(`window.__oc.asset(${JSON.stringify(message.name)},${JSON.stringify(page?.assets[message.name] ?? null)})`)
    else if (message.type === 'rendered') {
      clearTimeout(silence.current)
      setRendered(true)
    } else if (message.type === 'page') setAt({ n: message.n, total: message.total })
    else if (message.type === 'failed') {
      clearTimeout(silence.current)
      fail.current(message.reason ?? 'failed')
    }
  }

  if (!source) return null
  return (
    <View style={styles.fill}>
      <WebView
        ref={web}
        style={[styles.fill, { backgroundColor: colors.bg }, !rendered && styles.hidden]}
        originWhitelist={['*']}
        source={source}
        onMessage={(event) => void onMessage(event)}
        javaScriptEnabled
        domStorageEnabled={false}
        setSupportMultipleWindows={false}
        allowFileAccess={false}
        setBuiltInZoomControls
        setDisplayZoomControls={false}
        onShouldStartLoadWithRequest={(request) => {
          if (request.url === BASE || request.url === 'about:blank') return true
          if (isHttpUrl(request.url) && !request.url.startsWith(BASE)) void Linking.openURL(request.url)
          return false
        }}
        onRenderProcessGone={() => fail.current('failed')}
      />
      {!rendered ? (
        <View style={[StyleSheet.absoluteFill, styles.center]} pointerEvents="none">
          <ActivityIndicator color={colors.text3} />
          <Text style={[styles.note, { color: colors.text3 }]}>{t('chat.file.loading')}</Text>
        </View>
      ) : at && at.total > 1 ? (
        <View style={styles.counter} pointerEvents="none">
          <Text style={[styles.count, { color: colors.text2, backgroundColor: colors.card, boxShadow: colors.raised }]}>
            {t('chat.file.page', { n: at.n, total: at.total })}
          </Text>
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  // Not zero: a WebView with no opacity may not draw at all.
  hidden: { opacity: 0.01 },
  center: { alignItems: 'center', justifyContent: 'center', gap: 12 },
  note: { fontSize: 13 },
  counter: { position: 'absolute', bottom: 12, left: 0, right: 0, alignItems: 'center' },
  count: { fontSize: 12, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, overflow: 'hidden' },
})
