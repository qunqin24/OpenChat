import { useQuery } from '@tanstack/react-query'
import * as Clipboard from 'expo-clipboard'
import { ArrowLeft, Copy, RotateCw, X } from 'lucide-react-native'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, FlatList, Modal, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native'
import { useReducedMotion } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import type { TraceRequest } from '@openchat/api-client'
import { queryKeys } from '@openchat/chat-core/query-keys'
import {
  describeParts,
  messagesOf,
  prettyJson,
  responseOf,
  systemOf,
  toolsOf,
  traceFigures,
  traceRows,
  traceSpans,
  type TraceRow,
  type TraceSpan,
} from '@openchat/chat-core/trace'

import { Chips } from '@/components/Chips'
import { HeaderIcon } from '@/components/Header'
import { SearchField } from '@/components/SearchField'
import { Toaster } from '@/components/Toaster'
import { api, unwrap } from '@/lib/api'
import { toast } from '@/lib/toast'
import { chunkText, clock, dateTime, preview, seconds } from '@/lib/trace-text'
import { useColors } from '@/theme'

interface Props {
  conversationId: string
  /** A run is going: the trace is followed. */
  running: boolean
  onClose: () => void
}

/** A request, or one row of it, opened. */
interface Selection {
  request: number
  row: string | null
}

/**
 * 轨迹, full screen (the web's TraceView): an administrator's own conversation
 * as the model saw it - every request with its times, under each what it added
 * and what came back; a tap opens what was sent and returned. Mounted while
 * open. Only for administrators, and only while the server records traces.
 */
export function TraceScreen({ conversationId, running, onClose }: Props) {
  const { t } = useTranslation()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const reduced = useReducedMotion()
  const trace = useQuery({
    queryKey: queryKeys.trace(conversationId),
    queryFn: async ({ signal }) =>
      unwrap(await api.GET('/conversations/{conversationId}/trace', { params: { path: { conversationId } }, signal })),
    refetchInterval: running ? 2000 : false,
    staleTime: 0,
  })
  // The last request is recorded as the run ends, after the last poll of it.
  const { refetch } = trace
  const wasRunning = useRef(running)
  useEffect(() => {
    if (wasRunning.current && !running) void refetch()
    wasRunning.current = running
  }, [running, refetch])

  const requests = useMemo(() => trace.data?.requests ?? [], [trace.data])
  const rows = useMemo(() => traceRows(requests), [requests])
  const [selection, setSelection] = useState<Selection | null>(null)
  const current = selection ? requests[selection.request] : undefined
  const back = () => (current ? setSelection(null) : onClose())
  // By hand only: the poll of a run does not pull the spinner down.
  const [pulled, setPulled] = useState(false)
  const pull = () => {
    setPulled(true)
    void refetch().finally(() => setPulled(false))
  }

  return (
    <Modal visible animationType={reduced ? 'none' : 'slide'} onRequestClose={back} statusBarTranslucent navigationBarTranslucent>
      <View style={[styles.page, { backgroundColor: colors.bg, paddingTop: insets.top }]}>
        <View style={[styles.bar, { borderBottomColor: colors.line }]}>
          <HeaderIcon onPress={back} label={t(current ? 'chat.attach.back' : 'settings.close')}>
            {current ? <ArrowLeft size={22} color={colors.text} /> : <X size={22} color={colors.text} />}
          </HeaderIcon>
          <Text style={[styles.title, { color: colors.text }]} numberOfLines={1} accessibilityRole="header">
            {current && selection ? t('trace.detail', { index: selection.request + 1 }) : t('trace.title')}
          </Text>
          <HeaderIcon onPress={() => void refetch()} label={t('trace.refresh')} disabled={trace.isFetching}>
            <RotateCw size={20} color={colors.text} />
          </HeaderIcon>
        </View>

        {/* What was read before stays when the next reading fails. */}
        {trace.isError && trace.data ? (
          <Pressable style={[styles.retry, { backgroundColor: colors.errFill }]} onPress={() => void refetch()} accessibilityRole="button">
            <Text style={[styles.quiet, { color: colors.errInk }]}>{t('trace.retry')}</Text>
          </Pressable>
        ) : null}

        {trace.isPending ? (
          <View style={styles.state}>
            {/* Offline, the query waits rather than fails. */}
            {trace.fetchStatus === 'paused' ? (
              <Pressable style={styles.retry} onPress={() => void refetch()} accessibilityRole="button">
                <Text style={[styles.quiet, { color: colors.text2 }]}>{t('trace.retry')}</Text>
              </Pressable>
            ) : (
              <ActivityIndicator color={colors.text3} accessibilityLabel={t('state.loading')} />
            )}
          </View>
        ) : !trace.data ? (
          <View style={styles.state}>
            <Pressable style={styles.retry} onPress={() => void refetch()} accessibilityRole="button">
              <Text style={[styles.quiet, { color: colors.text2 }]}>{t('trace.retry')}</Text>
            </Pressable>
          </View>
        ) : requests.length === 0 ? (
          <View style={styles.state}>
            <Text style={[styles.emptyTitle, { color: colors.text }]}>{t('trace.empty')}</Text>
            <Text style={[styles.quiet, { color: colors.text3 }]}>{t('trace.empty-hint', { days: trace.data.retentionDays })}</Text>
          </View>
        ) : null}

        {requests.length > 0 ? (
          // Hidden rather than gone under an opened request: it keeps its place.
          <View style={[styles.page, current && styles.hidden]}>
            <Overview requests={requests} rows={rows} pulled={pulled} onPull={pull} onSelect={setSelection} />
          </View>
        ) : null}
        {current && selection ? (
          <Detail key={`${selection.request}:${selection.row ?? ''}`} request={current} row={rows.find((r) => r.key === selection.row)} />
        ) : null}
      </View>
      <Toaster />
    </Modal>
  )
}

type Item =
  | { key: string; kind: 'request'; request: number }
  | { key: string; kind: 'row'; row: TraceRow }
  | { key: string; kind: 'tool-time'; span: TraceSpan }

function Overview({
  requests,
  rows,
  pulled,
  onPull,
  onSelect,
}: {
  requests: TraceRequest[]
  rows: TraceRow[]
  pulled: boolean
  onPull: () => void
  onSelect: (selection: Selection) => void
}) {
  const { t } = useTranslation()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const [search, setSearch] = useState('')
  const needle = search.trim().toLowerCase()
  const { spans, total } = useMemo(() => traceSpans(requests), [requests])

  const figures = useMemo(() => {
    let input = 0
    let output = 0
    let cached = 0
    for (const r of requests) {
      input += traceFigures(r).promptTokens
      output += r.outputTokens
      cached += r.cacheReadTokens
    }
    return { input, output, hit: input > 0 ? cached / input : null }
  }, [requests])

  const items = useMemo(() => {
    const out: Item[] = []
    requests.forEach((_, index) => {
      const shown = rows.filter((row) => row.request === index && (!needle || `${row.name ?? ''} ${row.text}`.toLowerCase().includes(needle)))
      if (needle && shown.length === 0) return
      out.push({ key: `r${index}`, kind: 'request', request: index })
      for (const row of shown) out.push({ key: row.key, kind: 'row', row })
      const tool = spans.find((span) => span.kind === 'tool' && span.request === index)
      if (tool && !needle) out.push({ key: `t${index}`, kind: 'tool-time', span: tool })
    })
    return out
  }, [requests, rows, spans, needle])

  const chips = [
    t('trace.requests', { count: requests.length }),
    t('trace.total', { seconds: seconds(total) }),
    t('trace.tokens', { input: figures.input, output: figures.output }),
    ...(figures.hit !== null ? [t('trace.cache', { percent: Math.round(figures.hit * 100) })] : []),
  ]

  return (
    <FlatList
      data={items}
      keyExtractor={(item) => item.key}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 24 }]}
      refreshControl={<RefreshControl refreshing={pulled} onRefresh={onPull} colors={[colors.text]} progressBackgroundColor={colors.card} />}
      ListHeaderComponent={
        <View style={styles.head}>
          <View style={styles.figures}>
            {chips.map((text) => (
              <Text key={text} style={[styles.figure, { color: colors.text2, backgroundColor: colors.field }]}>
                {text}
              </Text>
            ))}
          </View>
          <SearchField value={search} onChange={setSearch} placeholder={t('trace.search')} />
        </View>
      }
      ListEmptyComponent={<Text style={[styles.quiet, styles.none, { color: colors.text3 }]}>{t('settings.no-results')}</Text>}
      renderItem={({ item }) => {
        if (item.kind === 'tool-time') {
          return (
            <View style={styles.toolTime}>
              <Text style={[styles.meta, { color: colors.text3 }]}>
                {t('trace.track.tool')} · {seconds(item.span.end - item.span.start)} s
              </Text>
              <Bar span={item.span} total={total} />
            </View>
          )
        }
        if (item.kind === 'request') {
          const request = requests[item.request]!
          const span = spans.find((s) => s.kind === 'model' && s.request === item.request)!
          const failed = request.status === 'error'
          return (
            <Pressable
              onPress={() => onSelect({ request: item.request, row: null })}
              accessibilityRole="button"
              style={({ pressed }) => [styles.request, { borderTopColor: colors.line, backgroundColor: pressed ? colors.press : 'transparent' }]}
            >
              <View style={styles.line}>
                <Text style={[styles.requestTitle, { color: failed ? colors.errInk : colors.text }]} numberOfLines={1}>
                  #{item.request + 1} · {t(`trace.request-kind.${request.kind === 'compression' ? 'compression' : 'chat'}`)}
                  {failed ? ` · ${t('trace.failed')}` : ''}
                </Text>
                <Text style={[styles.meta, { color: colors.text3 }]}>{clock(request.startedAt)}</Text>
              </View>
              <Text style={[styles.meta, { color: colors.text3 }]}>
                {seconds(request.durationMs)} s
                {request.firstTokenMs != null ? ` · ${t('trace.fact.first-token')} ${seconds(request.firstTokenMs)} s` : ''}
                {` · ${t('trace.tokens', { input: traceFigures(request).promptTokens, output: request.outputTokens })}`}
              </Text>
              <Bar span={span} total={total} />
            </Pressable>
          )
        }
        const { row } = item
        const code = row.kind === 'tool_call' || row.kind === 'tool_result'
        return (
          <Pressable
            onPress={() => onSelect({ request: row.request, row: row.key })}
            accessibilityRole="button"
            style={({ pressed }) => [styles.row, { backgroundColor: pressed ? colors.press : 'transparent' }]}
          >
            <Tag>{t(`trace.kind.${row.kind}`)}</Tag>
            <Text style={[styles.rowText, code && styles.code, { color: row.error ? colors.errInk : colors.text }]} numberOfLines={2}>
              {row.name ? <Text style={styles.name}>{row.name} </Text> : null}
              {preview(row.text) || t('trace.empty-text')}
            </Text>
          </Pressable>
        )
      }}
    />
  )
}

/** Where on the timeline of the whole conversation this ran; the wait for the first token paler. */
function Bar({ span, total }: { span: TraceSpan; total: number }) {
  const colors = useColors()
  const share = (ms: number, of: number) => `${of > 0 ? (ms / of) * 100 : 0}%` as const
  const length = span.end - span.start
  return (
    <View style={[styles.lane, { backgroundColor: colors.field }]}>
      <View
        style={[
          styles.span,
          { left: share(span.start, total), width: share(length, total), backgroundColor: span.error ? colors.errInk : span.kind === 'tool' ? colors.text3 : colors.text },
        ]}
      >
        {span.firstAt !== undefined ? <View style={[styles.wait, { width: share(span.firstAt - span.start, length), backgroundColor: colors.track }]} /> : null}
      </View>
    </View>
  )
}

function Tag({ children }: { children: ReactNode }) {
  const colors = useColors()
  return <Text style={[styles.tag, { color: colors.text2, backgroundColor: colors.field }]}>{children}</Text>
}

type Tab = 'content' | 'overview' | 'request' | 'response' | 'raw'

type Block =
  | { key: string; kind: 'heading'; title: string; copy?: string }
  | { key: string; kind: 'fact'; label: string; value: string; error?: boolean }
  | { key: string; kind: 'text'; text: string; code: boolean; error?: boolean }

/**
 * One request, or one row of it. Each tab is a list of blocks, long text cut
 * into many, so that only what is on screen is drawn; selecting stays within a
 * block, and each part has a button that copies the whole of it.
 */
function Detail({ request, row }: { request: TraceRequest; row?: TraceRow }) {
  const { t } = useTranslation()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const tabs: Tab[] = row ? ['content', 'overview', 'request', 'response', 'raw'] : ['overview', 'request', 'response', 'raw']
  const [tab, setTab] = useState<Tab>(tabs[0]!)

  const blocks = useMemo(() => {
    const out: Block[] = []
    const heading = (title: string, copy?: string) => out.push({ key: `${out.length}`, kind: 'heading', title, copy })
    const text = (value: string, code = false, error = false) => {
      for (const piece of chunkText(value || '—')) out.push({ key: `${out.length}`, kind: 'text', text: piece, code, error })
    }
    const fact = (label: string, value: string, error = false) => out.push({ key: `${out.length}`, kind: 'fact', label, value, error })

    if (tab === 'content' && row) {
      const code = row.kind === 'tool_call' || row.kind === 'tool_result'
      const value = row.kind === 'tool_call' ? prettyJson(row.text) : row.text
      heading([t(`trace.kind.${row.kind}`), row.name].filter(Boolean).join(' · '), value)
      text(value || t('trace.empty-text'), code, row.error)
    } else if (tab === 'overview') {
      const figures = traceFigures(request)
      fact(t('trace.fact.status'), request.status === 'ok' ? t('trace.ok') : `${t('trace.failed')} · ${request.errorCode ?? ''}`, request.status === 'error')
      if (request.errorMessage) fact(t('trace.fact.error'), request.errorMessage, true)
      fact(t('trace.fact.model'), request.servedModel && request.servedModel !== request.modelId ? `${request.modelId} → ${request.servedModel}` : request.modelId)
      fact(t('trace.fact.channel'), request.channelName || '—')
      fact(t('trace.fact.started'), dateTime(request.startedAt))
      fact(t('trace.fact.duration'), `${seconds(request.durationMs)} s`)
      fact(t('trace.fact.first-token'), request.firstTokenMs != null ? `${seconds(request.firstTokenMs)} s` : '—')
      fact(t('trace.fact.generation'), figures.generationMs != null ? `${seconds(figures.generationMs)} s` : '—')
      fact(t('trace.fact.throughput'), figures.throughput != null ? `${figures.throughput.toFixed(1)} tok/s` : '—')
      fact(t('trace.fact.input'), t('trace.fact.input-value', { total: figures.promptTokens, cached: request.cacheReadTokens, written: request.cacheWriteTokens }))
      fact(t('trace.fact.cache'), figures.cacheHit != null ? `${Math.round(figures.cacheHit * 100)}%` : '—')
      fact(t('trace.fact.output'), t('trace.fact.output-value', { total: request.outputTokens, reasoning: request.reasoningTokens }))
      fact(t('trace.fact.cost'), request.cost != null ? `$${request.cost.toFixed(6)}` : '—')
      if (request.estimated) fact('', t('trace.estimated'))
    } else if (tab === 'request') {
      const system = systemOf(request)
      heading(t('trace.section.system'), system)
      text(system)
      const messages = messagesOf(request).filter((m) => m.role !== 'system')
      heading(t('trace.section.messages', { count: messages.length }))
      for (const message of messages) {
        const said = describeParts(message.parts)
        heading(t(`trace.role.${message.role}`, { defaultValue: message.role }), said)
        text(said)
      }
      const tools = toolsOf(request)
      const names = tools.map((tool) => tool.name).join(', ')
      heading(t('trace.section.tools', { count: tools.length }), names)
      text(names)
    } else if (tab === 'response') {
      const response = responseOf(request)
      const said = response ? describeParts(response.parts) : ''
      heading(t('trace.tab.response'), said)
      text(response && response.parts.length === 0 ? t('trace.empty-text') : said)
    } else if (tab === 'raw') {
      const raw = JSON.stringify({ request: request.request, response: request.response }, null, 2)
      heading(t('trace.tab.raw'), raw)
      text(raw, true)
    }
    return out
  }, [tab, row, request, t])

  const copy = (value: string) =>
    // Android refuses what is too long for the clipboard.
    Clipboard.setStringAsync(value).then(
      () => toast.info(t('mobile.copied')),
      () => toast.error(t('mobile.file.copy-failed')),
    )

  return (
    <View style={styles.page}>
      <View style={styles.tabs}>
        <Chips items={tabs.map((key) => ({ key, label: t(`trace.tab.${key}`) }))} value={tab} onChange={setTab} label={t('trace.title')} />
      </View>
      <FlatList
        // Each tab starts at its top.
        key={tab}
        data={blocks}
        keyExtractor={(block) => block.key}
        // Android loses the selection of text it takes out of the window.
        removeClippedSubviews={false}
        contentContainerStyle={[styles.blocks, { paddingBottom: insets.bottom + 24 }]}
        renderItem={({ item }) => {
          if (item.kind === 'heading') {
            return (
              <View style={styles.heading}>
                <Text style={[styles.headingText, { color: colors.text3 }]} accessibilityRole="header">
                  {item.title}
                </Text>
                {item.copy ? (
                  <HeaderIcon onPress={() => void copy(item.copy!)} label={`${t('chat.copy')} ${item.title}`}>
                    <Copy size={16} color={colors.text3} />
                  </HeaderIcon>
                ) : null}
              </View>
            )
          }
          if (item.kind === 'fact') {
            return (
              <View style={[styles.fact, { borderBottomColor: colors.line }]}>
                {item.label ? <Text style={[styles.factLabel, { color: colors.text3 }]}>{item.label}</Text> : null}
                <Text selectable style={[styles.factValue, { color: item.error ? colors.errInk : colors.text }]}>
                  {item.value}
                </Text>
              </View>
            )
          }
          return (
            <Text selectable style={[item.code ? styles.pre : styles.prose, { color: item.error ? colors.errInk : colors.text }]}>
              {item.text}
            </Text>
          )
        }}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  hidden: { display: 'none' },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingBottom: 4, borderBottomWidth: StyleSheet.hairlineWidth },
  title: { flex: 1, fontSize: 16, fontWeight: '600', textAlign: 'center' },
  retry: { minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 },
  state: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 32 },
  quiet: { fontSize: 14, lineHeight: 20, textAlign: 'center' },
  emptyTitle: { fontSize: 16, fontWeight: '600', textAlign: 'center' },
  none: { paddingVertical: 28 },
  list: { paddingHorizontal: 12 },
  head: { gap: 10, paddingVertical: 12 },
  figures: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  figure: { fontSize: 13, lineHeight: 18, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 12, overflow: 'hidden' },
  request: { gap: 4, paddingHorizontal: 8, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  requestTitle: { flex: 1, fontSize: 15, fontWeight: '600' },
  meta: { fontSize: 12, lineHeight: 17, fontVariant: ['tabular-nums'] },
  lane: { height: 4, borderRadius: 2, marginTop: 2 },
  span: { position: 'absolute', top: 0, bottom: 0, minWidth: 3, borderRadius: 2, overflow: 'hidden' },
  wait: { height: 4 },
  toolTime: { gap: 3, paddingHorizontal: 8, paddingVertical: 6 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, minHeight: 44, paddingHorizontal: 8, paddingVertical: 10, borderRadius: 12 },
  tag: { fontSize: 11, lineHeight: 16, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, overflow: 'hidden' },
  rowText: { flex: 1, fontSize: 14, lineHeight: 20 },
  name: { fontWeight: '600' },
  code: { fontFamily: 'monospace', fontSize: 12.5 },
  tabs: { paddingHorizontal: 12, paddingVertical: 10 },
  blocks: { paddingHorizontal: 16 },
  heading: { flexDirection: 'row', alignItems: 'center', minHeight: 44, marginTop: 4 },
  headingText: { flex: 1, fontSize: 13, fontWeight: '600' },
  fact: { flexDirection: 'row', gap: 12, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  factLabel: { width: 100, fontSize: 14, lineHeight: 20 },
  factValue: { flex: 1, fontSize: 14, lineHeight: 20 },
  prose: { fontSize: 14, lineHeight: 21 },
  pre: { fontFamily: 'monospace', fontSize: 12, lineHeight: 18 },
})
