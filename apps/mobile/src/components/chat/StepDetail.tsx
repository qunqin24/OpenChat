import type { PluginCallProgress, PluginCodeProgress } from '@openchat/api-client'
import * as Clipboard from 'expo-clipboard'
import { Check, ChevronRight, Copy } from 'lucide-react-native'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Image, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'

import { BROWSER_TOOL, browserProgressOf } from '@openchat/chat-core/browser-tool'
import { pluginName, pluginProgressOf } from '@openchat/chat-core/plugin-code'
import { isFailure, stepLabel, type ToolActivityStep } from '@openchat/chat-core/tool-activity'
import { isHttpUrl } from '@openchat/chat-core/urls'

import { serverUrl } from '@/config'
import { pictureHeaders } from '@/lib/picture-share'
import { useColors } from '@/theme'
import { useViewer } from './genui/pictures'

/** A picture a tool returned or took, served for its conversation. */
export const toolImage = (conversationId: string, id: string) =>
  `${serverUrl}/api/v1/conversations/${encodeURIComponent(conversationId)}/tool-images/${encodeURIComponent(id)}`

const isRunning = (step: ToolActivityStep) => step.status === 'running' || step.status === 'pending'

/** What a browser step left: the page it is on, and the picture when it took one. */
export function browserPage(step: ToolActivityStep) {
  const progress = browserProgressOf(step.result?.details, step.progress)
  const page = !isRunning(step) && progress?.url ? { url: progress.url, title: progress.title } : undefined
  const image = progress?.image && step.conversationId ? toolImage(step.conversationId, progress.image.id) : undefined
  return { page, image }
}

/** A plugin step's progress, its pictures' addresses, and whether there is anything to open. */
export function pluginDetail(step: ToolActivityStep) {
  const progress = pluginProgressOf(step.result?.details, step.progress)
  const id = step.conversationId
  const images = id ? (progress?.images ?? []).map((image) => toolImage(id, image.id)) : []
  const canOpen = progress !== null && (progress.calls.length > 0 || Boolean(progress.code) || Boolean(progress.error) || (progress.searches?.length ?? 0) > 0)
  return { progress, images, canOpen }
}

/** A step's pictures under its line, each a tap from full screen. Their room is held before they load. */
export function ToolPictures({ uris, title, wide }: { uris: string[]; title: string; wide?: boolean }) {
  const colors = useColors()
  const { viewer, showAll } = useViewer()
  if (uris.length === 0) return null
  return (
    <View style={styles.pictures}>
      {uris.map((uri, i) => (
        <Pressable
          key={uri}
          style={[wide ? styles.wide : styles.thumb, { backgroundColor: colors.panel, borderColor: colors.line }]}
          accessibilityRole="imagebutton"
          accessibilityLabel={title}
          onPress={() =>
            showAll(
              uris.map((each) => ({ uri: each, title })),
              i,
            )
          }
        >
          <Image source={{ uri, headers: pictureHeaders(uri) }} style={StyleSheet.absoluteFill} resizeMode={wide ? 'contain' : 'cover'} />
        </Pressable>
      ))}
      {viewer}
    </View>
  )
}

/** A browser or plugin step, whole: what a sheet shows of it. */
export function StepDetail({ step }: { step: ToolActivityStep }) {
  return step.call.name === BROWSER_TOOL ? <BrowserDetail step={step} /> : <PluginDetail step={step} />
}

function BrowserDetail({ step }: { step: ToolActivityStep }) {
  const { t } = useTranslation()
  const colors = useColors()
  const { page, image } = browserPage(step)
  const failed = isFailure(step.status)
  return (
    <View style={styles.detail}>
      <Text style={[styles.label, { color: colors.text }]} selectable>
        {stepLabel(t, step, isRunning(step))}
      </Text>
      {page ? (
        <Pressable
          disabled={!isHttpUrl(page.url)}
          onPress={() => void Linking.openURL(page.url)}
          accessibilityRole="link"
          style={styles.page}
        >
          {page.title ? <Text style={[styles.pageTitle, { color: colors.text }]}>{page.title}</Text> : null}
          <Text style={[styles.address, { color: colors.text3 }]}>{page.url}</Text>
        </Pressable>
      ) : null}
      {page ? <CopyRow text={page.url} label={t('chat.link-copy')} /> : null}
      {image ? <ToolPictures uris={[image]} title={t('browser.step.image')} wide /> : null}
      {/* Written for the model, in English, but the only account of what went wrong. */}
      {step.result && failed ? <Block text={step.result.content} failed /> : null}
    </View>
  )
}

function PluginDetail({ step }: { step: ToolActivityStep }) {
  const { t } = useTranslation()
  const colors = useColors()
  const [tab, setTab] = useState<'calls' | 'code'>('calls')
  const { progress, images } = pluginDetail(step)
  if (!progress) return null
  return (
    <View style={styles.detail}>
      {progress.code ? (
        <View style={[styles.tabs, { backgroundColor: colors.field }]} accessibilityRole="tablist">
          {(['calls', 'code'] as const).map((each) => (
            <Pressable
              key={each}
              style={[styles.tab, tab === each && { backgroundColor: colors.card }]}
              accessibilityRole="tab"
              accessibilityState={{ selected: tab === each }}
              onPress={() => setTab(each)}
            >
              <Text style={[styles.tabText, { color: tab === each ? colors.text : colors.text2 }]}>{t(`plugins.step.tab-${each}`)}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {tab === 'code' && progress.code ? (
        <Block text={progress.code} code />
      ) : (
        <>
          {progress.searches?.map((search, i) => (
            <View key={`s${i}`} style={styles.call}>
              <Text style={[styles.callName, { color: colors.text }]}>search()</Text>
              <Text style={[styles.address, { color: colors.text2 }]}>
                {t('plugins.step.search-line', { query: search.query || '*', count: search.found })}
              </Text>
            </View>
          ))}
          {progress.calls.map((call) => (
            <Call key={call.seq} call={call} progress={progress} />
          ))}
          {progress.error ? <Block text={progress.error} failed /> : null}
        </>
      )}
      <ToolPictures uris={images} title={t('plugins.step.image')} />
    </View>
  )
}

/** One call: its input, each argument on a line of its own, and its output. */
function Call({ call, progress }: { call: PluginCallProgress; progress: PluginCodeProgress }) {
  const { t } = useTranslation()
  const colors = useColors()
  const args = Object.entries(call.arguments ?? {}).map(([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
  const output = call.error ?? call.result
  const bad = call.status === 'failed' || call.status === 'denied'
  return (
    <View style={styles.call}>
      <Text style={[styles.callName, { color: colors.text }]}>
        {pluginName(progress, call.plugin)} · {call.tool}
        {call.status !== 'done' ? <Text style={{ color: bad ? colors.errInk : colors.text3 }}>{`  ${t(`plugins.step.call-${call.status}`)}`}</Text> : null}
      </Text>
      {args.length > 0 ? <Block text={args.join('\n')} title={t('plugins.step.request')} /> : null}
      {output !== undefined ? <Block text={laidOut(output, call.error !== undefined)} title={t('plugins.step.response')} failed={call.error !== undefined} /> : null}
    </View>
  )
}

/** JSON laid out; anything else, and JSON cut short, as it is. */
function laidOut(text: string, failed: boolean): string {
  if (failed || !/^[[{]/.test(text.trim())) return text
  try {
    return JSON.stringify(JSON.parse(text), null, 2)
  } catch {
    return text
  }
}

/** How much of a long text shows in its box before it scrolls. */
const BOX = 220

/** Words to read, select and copy: a box of its own that scrolls when they are long. */
function Block({ text, title, code, failed }: { text: string; title?: string; code?: boolean; failed?: boolean }) {
  const { t } = useTranslation()
  const colors = useColors()
  return (
    <View style={[styles.block, { backgroundColor: colors.code }]}>
      <View style={styles.blockHead}>
        <Text style={[styles.blockTitle, { color: colors.text3 }]}>{title ?? ''}</Text>
        <CopyRow text={text} label={t('chat.copy')} icon />
      </View>
      <ScrollView style={code ? styles.codeBox : styles.box} nestedScrollEnabled>
        <Text style={[styles.words, { color: failed ? colors.errInk : colors.text }]} selectable>
          {text}
        </Text>
      </ScrollView>
    </View>
  )
}

function CopyRow({ text, label, icon }: { text: string; label: string; icon?: boolean }) {
  const colors = useColors()
  const [copied, setCopied] = useState(false)
  const Mark = copied ? Check : Copy
  return (
    <Pressable
      style={icon ? styles.copyIcon : styles.copyRow}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() =>
        void Clipboard.setStringAsync(text).then(() => {
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        })
      }
    >
      <Mark size={15} color={colors.text2} />
      {icon ? null : <Text style={[styles.tabText, { color: colors.text2 }]}>{label}</Text>}
    </Pressable>
  )
}

/** The mark that says a step's line opens. */
export function More() {
  const colors = useColors()
  return <ChevronRight size={14} color={colors.text3} />
}

const styles = StyleSheet.create({
  pictures: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingTop: 6 },
  thumb: { width: 96, height: 96, borderRadius: 12, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth },
  wide: { width: '100%', aspectRatio: 1.6, borderRadius: 12, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth },
  detail: { gap: 12, paddingHorizontal: 8, paddingTop: 4, paddingBottom: 12 },
  label: { fontSize: 15, lineHeight: 22 },
  page: { gap: 2, minHeight: 44, justifyContent: 'center' },
  pageTitle: { fontSize: 15, lineHeight: 22, fontWeight: '600' },
  address: { fontSize: 13, lineHeight: 18 },
  tabs: { flexDirection: 'row', padding: 3, borderRadius: 14 },
  tab: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 11 },
  tabText: { fontSize: 14, fontWeight: '500' },
  call: { gap: 8 },
  callName: { fontSize: 14, lineHeight: 20, fontWeight: '600' },
  block: { borderRadius: 12, overflow: 'hidden' },
  blockHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 12 },
  blockTitle: { fontSize: 12 },
  box: { maxHeight: BOX },
  codeBox: { maxHeight: BOX * 1.6 },
  words: { fontFamily: 'monospace', fontSize: 13, lineHeight: 20, paddingHorizontal: 12, paddingBottom: 12 },
  copyIcon: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  copyRow: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, alignSelf: 'flex-start' },
})
