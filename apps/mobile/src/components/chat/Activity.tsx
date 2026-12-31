import { AlarmClock, AppWindow, Brain, ChevronDown, ChevronRight, FileSearch, FileText, History, Image as ImageIcon, NotebookPen, Plug, Search, TriangleAlert, Workflow, Wrench } from 'lucide-react-native'
import { createContext, useContext, useLayoutEffect, useRef, useState, type ComponentRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg'

import { BROWSER_TOOL } from '@openchat/chat-core/browser-tool'
import { CHAT_HISTORY_TOOL } from '@openchat/chat-core/chat-history-tool'
import { IMAGE_TOOL } from '@openchat/chat-core/image-tool'
import { isPluginTool } from '@openchat/chat-core/plugin-code'
import {
  activityHead,
  activitySegments,
  isFailure,
  plainSnippet,
  searchHits,
  stepLabel,
  type ActivityItem,
  type SearchHit,
  type ToolActivityStep,
} from '@openchat/chat-core/tool-activity'
import { isHttpUrl, siteName } from '@openchat/chat-core/urls'

import { Sheet } from '@/components/Sheet'
import { useColors } from '@/theme'
import { AnswerText } from './AnswerText'
import { useKeepInPlace } from './keep-in-place'
import { Markdown } from './Markdown'
import { SourceMark } from './SourceMark'
import { browserPage, More, pluginDetail, StepDetail, ToolPictures } from './StepDetail'
import { ThinkingIcon } from './ThinkingIcon'
import { LiveText, ThinkingOrb } from './ThinkingOrb'
import { heightOf, Unfold } from './Unfold'

/** Source marks stacked in the collapsed line, before the rest are counted. */
const HEAD_SOURCES = 4

/**
 * Opens a step's sheet, by the step's key. The sheet belongs to the whole
 * process, not to the step's line: that line goes when the process folds
 * itself away as the answer starts, and the reader may be in the sheet.
 */
const OpenStep = createContext<(key: string) => void>(() => undefined)

/**
 * How a reply was reached - its process (chat-core/reply-process.ts) - folded
 * into one line, as the web's ToolActivity: what the model is doing while it
 * works, and once it is done only how long it thought, as ChatGPT's "thought
 * for 20s" (a fold without thinking says what it did, with the sites it drew
 * on). Opened, everything lies flush with the answer, no rail down its side:
 * the words the model said on its way as it said them, and between those
 * words each run of thinking and steps folded into a line of its own
 * (`nested`); with nothing said on the way, the thinking and the steps
 * themselves. A search is the pages it found (a tap lists them), a page read
 * its site.
 */
export function ActivityLine(props: { items: ActivityItem[]; thinking: 'reasoning' | 'waiting' | 'retrying' | false }) {
  // Kept while it closes, so the sheet goes down with what it showed.
  const [shown, setShown] = useState<{ key: string; open: boolean } | null>(null)
  const item = props.items.find((each) => each.key === shown?.key)
  return (
    <OpenStep.Provider value={(key) => setShown({ key, open: true })}>
      <Process {...props} />
      {item?.kind === 'tool' ? <StepSheet step={item} open={shown!.open} onClose={() => setShown({ key: item.key, open: false })} /> : null}
    </OpenStep.Provider>
  )
}

function Process({
  items,
  thinking,
  nested = false,
}: {
  items: ActivityItem[]
  thinking: 'reasoning' | 'waiting' | 'retrying' | false
  nested?: boolean
}) {
  const { t } = useTranslation()
  const colors = useColors()
  const { title, active, failed, sources, thoughtOnly } = activityHead(t, items, thinking, !nested)
  const segments = activitySegments(items)
  // Open while the model works, so the reader watches it think and search;
  // folded away the moment the answer starts, so the answer is what is left
  // (as ChatGPT has it). Either way the reader may open or close it.
  const working = Boolean(active || thinking)
  const [open, setOpen] = useState(working)
  const [wasWorking, setWasWorking] = useState(working)
  if (working !== wasWorking) {
    setWasWorking(working)
    setOpen(working)
  }
  const Chevron = open ? ChevronDown : ChevronRight
  const marks = thoughtOnly ? [] : sources.slice(0, HEAD_SOURCES)
  const lastStep = items.findLast((item): item is Extract<ActivityItem, { kind: 'tool' }> => item.kind === 'tool')
  const [place, keep] = useKeepInPlace()
  if (items.length === 0 && !working) return null

  return (
    <View ref={place} collapsable={false}>
      <Pressable
        style={styles.head}
        onPress={() => keep(() => setOpen(!open))}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
      >
        {/* As the web's line: the orb while the model works; done, the last step's tool, or the bulb
            for thinking alone. */}
        <View style={styles.headIcon}>
          {working ? (
            <ThinkingOrb color={colors.text2} />
          ) : lastStep && !thoughtOnly ? (
            stepIcon(lastStep.call.name, colors.text2)
          ) : (
            <ThinkingIcon size={15} color={colors.text2} strokeWidth={1.75} />
          )}
        </View>
        {working ? (
          <LiveText text={title} style={[styles.title, nested && styles.nestedTitle]} />
        ) : (
          <Text style={[styles.title, nested && styles.nestedTitle, { color: colors.text2 }]} numberOfLines={1}>
            {title}
            {!thoughtOnly && failed > 0 ? <Text style={{ color: colors.errInk }}>{`  ${t('chat.tool.failures', { count: failed })}`}</Text> : null}
          </Text>
        )}
        {!open && marks.length > 0 ? (
          <View style={styles.marks}>
            {marks.map((hit, i) => (
              <View key={hit.url} style={i > 0 && styles.overlap}>
                <SourceMark url={hit.url} size={18} ring />
              </View>
            ))}
            {sources.length > HEAD_SOURCES ? <Text style={[styles.more, { color: colors.text3 }]}>+{sources.length - HEAD_SOURCES}</Text> : null}
          </View>
        ) : null}
        <Chevron size={15} color={colors.text3} />
      </Pressable>
      <Unfold open={open}>
        <View style={[styles.timeline, nested && styles.nestedTimeline]}>
          {segments
            ? segments.map((segment, i) =>
                segment.kind === 'note' ? (
                  <Moment key={segment.item.key} item={segment.item} working={working} />
                ) : (
                  <Process key={segment.key} items={segment.items} thinking={i === segments.length - 1 ? thinking : false} nested />
                ),
              )
            : items.map((item) => <Moment key={item.key} item={item} working={working} />)}
        </View>
      </Unfold>
    </View>
  )
}

/**
 * One thing that happened: a step beside its tool's icon; a thought, a step
 * quieter than the answer; words the model said on its way, as the answer's.
 */
function Moment({ item, working }: { item: ActivityItem; working: boolean }) {
  if (item.kind === 'tool')
    return (
      <View style={styles.step}>
        <View style={styles.markBox}>
          <StepMark step={item} />
        </View>
        <View style={styles.stepBody}>
          <Step step={item} id={item.key} />
        </View>
      </View>
    )
  if (item.kind === 'reasoning') return <Thought text={item.text} streaming={item.streaming ?? false} fresh={item.fresh ?? false} peek={working} />
  // Fresh only while it streams: the timeline mounts again each time the
  // reader opens it, and finished words are not faded in again.
  // As the answer is drawn: words said on the way may hold an interface.
  return <AnswerText text={item.text} streaming={item.streaming ?? false} fresh={(item.fresh ?? false) && (item.streaming ?? false)} />
}

/** How tall a thought's window is while the model works. */
const PEEK = 220
/** How tall a finished long thought's box is (the web's THOUGHT_BOX). */
const THOUGHT_BOX = 240
/** A thought only a line or so taller shows whole: a box to scroll one more line is not worth it. */
const THOUGHT_SLACK = 48

/**
 * A thought. While the model works only its last lines show, in a window kept
 * at the newest, faded at the top where it is cut (as the web's Thought), so a
 * long one does not push what follows a screen away; that window does not
 * scroll, since it is moved to its end with every token. Done, a long one is
 * a box of its own height that scrolls (nested in the transcript, which takes
 * the swipe back at its ends), faded at an edge with more beyond it; a short
 * one shows whole. Which it is is measured before it is drawn: laid out whole
 * first and boxed after, a long one flashed over the entire screen as it was
 * opened.
 */
function Thought({ text, streaming, fresh, peek }: { text: string; streaming: boolean; fresh: boolean; peek: boolean }) {
  const [height, setHeight] = useState(0)
  const [offset, setOffset] = useState(0)
  const content = useRef<ComponentRef<typeof View>>(null)
  useLayoutEffect(() => setHeight(heightOf(content.current)), [])
  const body = (
    <View ref={content} collapsable={false} onLayout={(event) => setHeight(event.nativeEvent.layout.height)}>
      <Markdown text={text} streaming={streaming} fresh={fresh && streaming} />
    </View>
  )
  if (!peek) {
    const boxed = height > THOUGHT_BOX + THOUGHT_SLACK
    return (
      <View style={styles.thought}>
        <ScrollView
          // Until it is measured, no taller than a box.
          style={boxed || height === 0 ? styles.thoughtBox : null}
          scrollEnabled={boxed}
          nestedScrollEnabled
          onScroll={(event) => setOffset(event.nativeEvent.contentOffset.y)}
          scrollEventThrottle={32}
        >
          {body}
        </ScrollView>
        {boxed && offset > 1 ? <ThoughtFade edge="top" /> : null}
        {boxed && offset < height - THOUGHT_BOX - 1 ? <ThoughtFade edge="bottom" /> : null}
      </View>
    )
  }
  return (
    <View style={[styles.thought, peek && styles.peek]}>
      {body}
      {peek && height > PEEK ? <ThoughtFade edge="top" /> : null}
    </View>
  )
}

/** The page's colour fading over a thought's edge where it is cut, so the cut line is not hard. */
function ThoughtFade({ edge }: { edge: 'top' | 'bottom' }) {
  const colors = useColors()
  const id = `thought-${edge}`
  return (
    <Svg style={[styles.thoughtFade, edge === 'top' ? { top: 0 } : { bottom: 0 }]} width="100%" height={edge === 'top' ? 56 : 40} pointerEvents="none">
      <Defs>
        <LinearGradient id={id} x1="0" y1={edge === 'top' ? '0' : '1'} x2="0" y2={edge === 'top' ? '1' : '0'}>
          <Stop offset="0" stopColor={colors.bg} stopOpacity={1} />
          <Stop offset="1" stopColor={colors.bg} stopOpacity={0} />
        </LinearGradient>
      </Defs>
      <Rect width="100%" height="100%" fill={`url(#${id})`} />
    </Svg>
  )
}

function StepMark({ step }: { step: ToolActivityStep }) {
  const colors = useColors()
  if (isFailure(step.status)) return <TriangleAlert size={15} color={colors.errInk} />
  return stepIcon(step.call.name, colors.text3)
}

/**
 * A step: a search as how many pages it found, their icons stacked, and the
 * query under it - a tap opens the results; a page read as the site, its icon,
 * and a tap opens the page; a browser or plugin step as its line and its
 * pictures, a tap opening all of it; anything else as its label.
 */
function Step({ step, id }: { step: ToolActivityStep; id: string }) {
  const { t } = useTranslation()
  const colors = useColors()
  const openStep = useContext(OpenStep)
  const hits = searchHits(step.result)
  const failure = isFailure(step.status)
  const fetched =
    step.call.name === 'web_fetch' && step.result?.status === 'succeeded'
      ? (step.result.details as { url?: string; title?: string } | undefined)
      : undefined
  const running = step.status === 'running' || step.status === 'pending'

  if (hits.length > 0) {
    const query = searchQuery(step)
    return (
      <Pressable onPress={() => openStep(id)} accessibilityRole="button" style={styles.found}>
        <View style={styles.foundHead}>
          <Text style={[styles.stepLabel, { color: colors.text2 }]}>{t('mobile.search-found', { count: hits.length })}</Text>
          <View style={styles.marks}>
            {onePerSite(hits).slice(0, HEAD_SOURCES).map((hit, i) => (
              <View key={hit.url} style={i > 0 && styles.overlap}>
                <SourceMark url={hit.url} size={18} ring />
              </View>
            ))}
          </View>
          <More />
        </View>
        {query ? (
          <Text style={[styles.query, { color: colors.text3 }]} numberOfLines={1}>
            {query}
          </Text>
        ) : null}
      </Pressable>
    )
  }

  if (fetched?.url) {
    const host = siteName(fetched.url)
    return (
      <Pressable onPress={isHttpUrl(fetched.url) ? () => void Linking.openURL(fetched.url!) : undefined} style={styles.foundHead}>
        <Text style={[styles.stepLabel, { color: colors.text2 }]} numberOfLines={1}>
          {t('mobile.browsed', { host })}
        </Text>
        <SourceMark url={fetched.url} size={18} />
      </Pressable>
    )
  }

  const browser = step.call.name === BROWSER_TOOL ? browserPage(step) : null
  const plugin = isPluginTool(step.call.name) ? pluginDetail(step) : null
  const opens = browser ? Boolean(browser.page || browser.image || (failure && step.result)) : Boolean(plugin?.canOpen)
  const label = stepLabel(t, step, Boolean((browser || plugin) && running))
  return (
    <View style={styles.found}>
      <Pressable
        disabled={!opens}
        onPress={() => openStep(id)}
        accessibilityRole={opens ? 'button' : undefined}
        style={styles.found}
        hitSlop={{ top: 8, bottom: 8 }}
      >
        <View style={styles.foundHead}>
          <Text style={[styles.stepLabel, { color: failure ? colors.errInk : colors.text2 }]}>{label}</Text>
          {opens ? <More /> : null}
        </View>
        {browser?.page ? (
          <Text style={[styles.query, { color: colors.text3 }]} numberOfLines={1}>
            {browser.page.title || browser.page.url}
          </Text>
        ) : null}
        {/* A failure's explanation is the text the model read: written for the
            model, in English, but the only account of what went wrong. */}
        {step.result && failure ? (
          <Text style={[styles.error, { color: colors.text3 }]} numberOfLines={4}>
            {step.result.content}
          </Text>
        ) : null}
      </Pressable>
      {browser?.image ? <ToolPictures uris={[browser.image]} title={t('browser.step.image')} /> : null}
      {plugin ? <ToolPictures uris={plugin.images} title={t('plugins.step.image')} /> : null}
    </View>
  )
}

const searchQuery = (step: ToolActivityStep) =>
  step.call.name === 'web_search' ? String((step.result?.details as { query?: unknown } | undefined)?.query ?? '') : ''

/** A step opened: a search's results, or all a browser or plugin step did. */
function StepSheet({ step, open, onClose }: { step: ToolActivityStep; open: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  const hits = searchHits(step.result)
  const title = hits.length > 0 ? searchQuery(step) || t('mobile.search-results') : undefined
  return (
    <Sheet open={open} onClose={onClose} title={title}>
      {hits.length > 0 ? hits.map((hit) => <Result key={hit.url} hit={hit} />) : <StepDetail step={step} />}
    </Sheet>
  )
}

/** One search result in the list: the site and when, the page's title, and a little of what it says. */
function Result({ hit }: { hit: SearchHit & { snippet?: string; published?: string } }) {
  const { i18n } = useTranslation()
  const colors = useColors()
  const day = hit.published ? formatDay(hit.published, i18n.language) : ''
  const snippet = hit.snippet ? plainSnippet(hit.snippet) : ''
  return (
    <Pressable
      onPress={isHttpUrl(hit.url) ? () => void Linking.openURL(hit.url) : undefined}
      accessibilityRole="link"
      style={({ pressed }) => [styles.result, pressed && { backgroundColor: colors.field }]}
    >
      <View style={styles.resultSite}>
        <SourceMark url={hit.url} size={20} />
        <Text style={[styles.resultHost, { color: colors.text }]} numberOfLines={1}>
          {siteName(hit.url)}
        </Text>
        {day ? <Text style={[styles.resultDay, { color: colors.text3 }]}>{day}</Text> : null}
      </View>
      <Text style={[styles.resultTitle, { color: colors.text }]} numberOfLines={2}>
        {hit.title || hit.url}
      </Text>
      {snippet ? (
        <Text style={[styles.resultSnippet, { color: colors.text3 }]} numberOfLines={2}>
          {snippet}
        </Text>
      ) : null}
    </Pressable>
  )
}

/** The hits with one per site, in order: four marks of the same site say less than four sites. */
function onePerSite(hits: SearchHit[]): SearchHit[] {
  const seen = new Set<string>()
  return hits.filter((hit) => {
    const site = siteName(hit.url)
    if (seen.has(site)) return false
    seen.add(site)
    return true
  })
}

/** A published day (YYYY-MM-DD) as the reader's language writes it. */
function formatDay(day: string, language: string): string {
  const date = new Date(`${day}T00:00:00`)
  if (Number.isNaN(date.getTime())) return day
  try {
    return new Intl.DateTimeFormat(language, { year: 'numeric', month: 'long', day: 'numeric' }).format(date)
  } catch {
    return day
  }
}

function stepIcon(name: string, color: string) {
  const props = { size: 15, color }
  if (name === 'web_search') return <Search {...props} />
  if (name === 'web_fetch') return <FileText {...props} />
  if (name === 'file_read') return <FileText {...props} />
  if (name === 'file_search') return <FileSearch {...props} />
  if (name === 'memory') return <Brain {...props} />
  if (name === CHAT_HISTORY_TOOL) return <History {...props} />
  if (name === 'scheduled_tasks') return <AlarmClock {...props} />
  if (name === 'document') return <NotebookPen {...props} />
  if (name === IMAGE_TOOL) return <ImageIcon {...props} />
  if (name === BROWSER_TOOL) return <AppWindow {...props} />
  if (isPluginTool(name)) return <Plug {...props} />
  if (name.startsWith('subagent')) return <Workflow {...props} />
  return <Wrench {...props} />
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 30 },
  // As wide as the model's mark above it (Reply's Who), so the two lines' words start together.
  headIcon: { width: 20, alignItems: 'center' },
  title: { flexShrink: 1, fontSize: 14, lineHeight: 20 },
  marks: { flexDirection: 'row', alignItems: 'center' },
  overlap: { marginLeft: -5 },
  more: { fontSize: 12, marginLeft: 4 },
  nestedTitle: { fontSize: 13 },
  // More room under the open process than between its lines: the answer starts there.
  timeline: { paddingTop: 10, paddingBottom: 6, gap: 12 },
  nestedTimeline: { paddingBottom: 0 },
  step: { flexDirection: 'row', gap: 10 },
  markBox: { width: 18, height: 22, justifyContent: 'center', alignItems: 'center' },
  stepBody: { flex: 1, minWidth: 0 },
  // A step quieter than the answer.
  thought: { opacity: 0.6 },
  peek: { maxHeight: PEEK, overflow: 'hidden', justifyContent: 'flex-end' },
  thoughtBox: { maxHeight: THOUGHT_BOX },
  thoughtFade: { position: 'absolute', left: 0 },
  found: { gap: 3 },
  foundHead: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 22 },
  stepLabel: { flexShrink: 1, fontSize: 14, lineHeight: 22 },
  query: { fontSize: 12, lineHeight: 17 },
  error: { fontSize: 12, lineHeight: 17 },
  result: { gap: 6, paddingHorizontal: 12, paddingVertical: 14, borderRadius: 16 },
  resultSite: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  resultHost: { flexShrink: 1, fontSize: 13, fontWeight: '600' },
  resultDay: { fontSize: 12 },
  resultTitle: { fontSize: 16, lineHeight: 23, fontWeight: '600' },
  resultSnippet: { fontSize: 14, lineHeight: 21 },
})
