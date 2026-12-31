import type { ConversationReference, Message, ReasoningEffort } from '@openchat/api-client'
import { useQueryClient } from '@tanstack/react-query'
import { AppWindow, BookOpen, Ghost, NotebookPen, SquarePen, Telescope, Workflow, X } from 'lucide-react-native'
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type ComponentRef } from 'react'
import { useTranslation } from 'react-i18next'
import { BlurTargetView } from 'expo-blur'
import { Alert, FlatList, Keyboard, Linking, Pressable, ScrollView, StyleSheet, Text, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native'
import { GestureDetector } from 'react-native-gesture-handler'
import { KeyboardAvoidingView, useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller'
import Animated, { FadeOut, useAnimatedStyle, useDerivedValue, withTiming } from 'react-native-reanimated'
import { useSafeAreaFrame, useSafeAreaInsets } from 'react-native-safe-area-context'

import type { AskAnswer } from '@openchat/chat-core/ask-user'
import { gapLabel, timeGaps } from '@openchat/chat-core/time-gap'
import { quoteMessage } from '@openchat/chat-core/document-selection'
import { imageRefMessage } from '@openchat/chat-core/image-ref'
import { skillMessage } from '@openchat/chat-core/skill-mention'
import { dictationErrorText, insertDictation, type DictationProblem } from '@openchat/chat-core/speech-input'
import { defaultModelId } from '@openchat/chat-core/model-capacity'
import { composerMode, reviseDraft } from '@openchat/chat-core/revise'
import { isRunning } from '@openchat/chat-core/run-state'
import { DEFAULT_TITLE } from '@openchat/chat-core/titles'
import { returnableFiles, startWroteNothing } from '@openchat/chat-core/start-failure'
import { acceptsOf, TEXT_TYPE } from '@openchat/chat-core/attachments'
import { askedQuestions, buildTurns, pendingPlan, pendingQuestion, regenerable, sentAfterReplies, type AssistantTurn, type Turn } from '@openchat/chat-core/transcript'

import { useAttachments } from '@/hooks/attachments'
import { useCompaction, useUndoCompaction } from '@/hooks/compaction'
import { useDictation } from '@/hooks/dictation'
import { useConversationDocuments } from '@/hooks/documents'
import { useSubagents } from '@/hooks/subagents'
import { whenKeyboardUp } from '@/lib/keyboard'
import { useSubagentPanel } from '@/lib/subagent-panel'
import { useConversation, useCreateConversation, useDeleteConversation } from '@/hooks/conversations'
import { useConversationEvents } from '@/hooks/events'
import { useHandWatch } from '@/hooks/hand'
import { useMessages } from '@/hooks/messages'
import { useResearchPlan } from '@/hooks/research'
import { useTurnNavigation } from '@/hooks/turn-navigation'
import { freshModels, useChatFeatures, useChatModels, useModelMarks, useUpdateConversationSettings } from '@/hooks/models'
import { useAnswerQuestion, useCancelRun, useEditMessage, useRegenerate, useSendMessage } from '@/hooks/send'
import { useAvailableSkills } from '@/hooks/skills'
import { addAnswerQuote } from '@/lib/answer-quote'
import { useComposerPrefs } from '@/lib/composer-prefs'
import { useDocumentQuote, useDocumentScreen } from '@/lib/documents'
import { pictureRefsOf, usePictureRefs } from '@/lib/picture-refs'
import { useShared } from '@/lib/shared'
import { useUser } from '@/lib/session'
import { useChatStore } from '@/lib/store'
import { toast } from '@/lib/toast'
import { EdgeVeil } from '@/components/EdgeVeil'
import { HEADER, HeaderIcon, MenuIcon } from '@/components/Header'
import { Press } from '@/components/Press'
import type { InputHandle } from '@/components/TextInput'
import { useColors } from '@/theme'
import { AskSheet } from './AskSheet'
import { AskUserDock } from './AskUserDock'
import { AttachMenu } from './AttachMenu'
import { ContextMeter } from './ContextMeter'
import { EffortSlider } from './EffortSlider'
import { JumpButton } from './JumpButton'
import { TraceScreen } from './TraceScreen'
import { NavigatorTitle, TurnNavigator } from './TurnNavigator'
import { KeepInPlace, rowAbove } from './keep-in-place'
import { ModelSheet } from './ModelSheet'
import { AttachmentTray, type Token } from './AttachmentTray'
import { Composer } from './Composer'
import { Divider } from './Divider'
import { DocumentScreen } from './DocumentScreen'
import { SubagentReportLines } from './SubagentLines'
import { SubagentPanel } from './SubagentPanel'
import { QuoteCard } from './QuoteCard'
import { Sheet, SheetOption } from '@/components/Sheet'
import { ChoicesContext, type ChoicesActions } from './genui/GenUIBlock'
import { ImageSource, proxiedImages } from './genui/pictures'
import { PendingReply, RefusedReply, Reply } from './Reply'
import { PlanRevising, type PlanActions } from './ResearchPlanCard'
import { Rise, useRise, type RiseRole } from './Rise'
import { UNFOLD_MS } from './Unfold'
import { UserBubble } from './UserBubble'
import { Welcome } from './Welcome'

interface Props {
  /** The conversation shown; none on the new-chat screen. */
  conversationId?: string
  /** The first message of a new chat made a conversation, which this view shows from now on. */
  onCreated: (conversationId: string) => void
  /** That conversation was removed, the server having refused the message before writing anything. */
  onRemoved: (conversationId: string) => void
  /** The address should name this conversation now (the server took the first message). */
  onSettled: (conversationId: string) => void
  /** The conversation is gone (deleted elsewhere): a new chat. */
  onGone: () => void
  onOpenDrawer: () => void
  onNewChat: () => void
}

type Row =
  | { key: string; kind: 'turn'; turn: Turn }
  | { key: string; kind: 'divider'; label: string; compaction?: boolean }
  | { key: string; kind: 'outbox' }
  | { key: string; kind: 'pending' }

/** Distance from the bottom, in px, still counted as being at the end. */
const BOTTOM_SLACK = 48

const turnModel = (turn: AssistantTurn) => turn.live?.run.model ?? turn.responses.find((m) => m.model)?.model

/**
 * One conversation, or the new-chat screen: the web's ChatView on a phone. The
 * transcript is an inverted list - its end is where it opens, and a growing
 * answer pushes nothing the reader is looking at - and the composer (or the
 * model's question) sits under it, above the keyboard.
 */
export function ChatView({ conversationId, onCreated, onRemoved, onSettled, onGone, onOpenDrawer, onNewChat }: Props) {
  const { t, i18n } = useTranslation()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const queryClient = useQueryClient()
  const user = useUser()
  const userId = user?.id ?? ''

  const [input, setInput] = useState('')
  const [showJump, setShowJump] = useState(false)
  const list = useRef<FlatList<Row>>(null)
  const dock = useRef<ComponentRef<typeof View>>(null)

  const conversation = useConversation(conversationId)
  const messages = useMessages(conversationId)
  const models = useChatModels()
  const features = useChatFeatures()
  const createConversation = useCreateConversation()
  const deleteConversation = useDeleteConversation()
  const sendMessage = useSendMessage(conversationId ?? '')
  const cancelRun = useCancelRun(conversationId ?? '')
  const regenerate = useRegenerate(conversationId ?? '')
  const editMessage = useEditMessage(conversationId ?? '')
  const answerQuestion = useAnswerQuestion(conversationId ?? '')
  const researchPlan = useResearchPlan(conversationId ?? '')
  const summary = useCompaction(conversationId)
  const undoCompaction = useUndoCompaction(conversationId ?? '')
  const updateSettings = useUpdateConversationSettings()

  useConversationEvents(conversationId, onGone)

  const live = useChatStore((s) => (conversationId ? s.live[conversationId] : undefined))
  const outgoing = useChatStore((s) => s.outbox[conversationId ?? ''])
  const post = useChatStore((s) => s.post)
  const unpost = useChatStore((s) => s.unpost)
  const refusals = useChatStore((s) => s.refusals)
  const replacing = useChatStore((s) => s.replacing[conversationId ?? ''])
  // A temporary chat, made or about to be (the new chat's switch).
  const temporaryChat = useChatStore((s) => s.temporaryChat)
  const setTemporaryChat = useChatStore((s) => s.setTemporaryChat)
  const temporaryMode = conversationId ? Boolean(conversation.data?.temporary) : temporaryChat

  const superseded =
    isRunning(live) || sendMessage.isPending || regenerate.isPending || editMessage.isPending || Boolean(outgoing) || Boolean(replacing)
  const working = superseded || answerQuestion.isPending || researchPlan.isPending

  // The model, effort and web access: the conversation's own, else what was
  // picked here, else what was last picked anywhere, else the first offered
  // (web ChatView has the full reasoning).
  const saved = useComposerPrefs((s) => s.byUser[userId]) ?? {}
  const savePrefs = useComposerPrefs((s) => s.save)
  const available = useMemo(() => models.data ?? [], [models.data])
  const modelById = useMemo(() => new Map(available.map((m) => [m.id, m])), [available])
  const [draftModel, setDraftModel] = useState<string>()
  const offered = (id: string | null | undefined) => (id && (models.data === undefined || modelById.has(id)) ? id : undefined)
  const modelId = offered(conversation.data?.model) ?? offered(draftModel) ?? defaultModelId(available, saved.model)

  const pickModel = (id: string) => {
    setDraftModel(id)
    savePrefs(userId, { model: id })
    if (conversationId) updateSettings.mutate({ conversationId, model: id })
  }
  const [draftEffort, setDraftEffort] = useState<ReasoningEffort>()
  const effort = conversation.data?.reasoningEffort ?? draftEffort ?? saved.effort ?? 'auto'
  const thinkingLevels = useMemo(() => modelById.get(modelId)?.reasoningEfforts ?? [], [modelById, modelId])
  const canThink = thinkingLevels.length > 0
  const pickEffort = (next: ReasoningEffort) => {
    setDraftEffort(next)
    savePrefs(userId, { effort: next })
    if (conversationId) updateSettings.mutate({ conversationId, reasoningEffort: next })
  }
  const effortLevels = useMemo<ReasoningEffort[]>(() => ['auto', ...thinkingLevels], [thinkingLevels])
  // What the next run answers with, chosen from the message box: how hard the
  // model thinks, on a slider in the box's place, and from there which model.
  // The models are a window of their own, which takes the keyboard down: it
  // comes back with the message once they are done with.
  const [choosing, setChoosing] = useState<'effort' | 'model' | null>(null)
  const composer = useRef<InputHandle>(null)
  const wasTyping = useRef(false)
  const startChoosing = () => {
    wasTyping.current = Keyboard.isVisible()
    setChoosing(canThink ? 'effort' : 'model')
  }
  const closeEffort = useCallback(() => setChoosing(null), [])
  const closeModels = useCallback(() => {
    setChoosing(null)
    if (wasTyping.current) setTimeout(() => composer.current?.focus(), REFOCUS_MS)
  }, [])
  const [focused, setFocused] = useState(false)
  const aside = useDerivedValue(() => withTiming(choosing === 'effort' ? 0 : 1, { duration: 160 }))
  const page = useRef<ComponentRef<typeof View>>(null)
  // Clear of the gesture bar at rest; with the keyboard up the page is already
  // lifted by all of it, so the bar's room goes, following the keyboard.
  const keyboard = useReanimatedKeyboardAnimation()
  const headerHeight = insets.top + HEADER
  const { height: pageHeight, width: pageWidth } = useSafeAreaFrame()
  // Inside the box: the dock's margins and the box's padding off the page.
  const quoteRoom = pageWidth - 36
  const resting = insets.bottom + 10
  const dockSpace = useAnimatedStyle(() => ({ paddingBottom: resting + (8 - resting) * keyboard.progress.value, opacity: aside.value }))
  // The transcript goes down by the room the box gives up, in the same frame.
  const transcriptFoot = useAnimatedStyle(() => ({ bottom: (8 - resting) * keyboard.progress.value }))
  const [draftWebSearch, setDraftWebSearch] = useState<boolean>()
  const webSearch = conversation.data?.webSearch ?? draftWebSearch ?? saved.webSearch ?? true
  const canSearch = (features.data?.webSearch ?? false) && (modelById.get(modelId)?.toolCall ?? true)
  const toggleWebSearch = () => {
    const next = !webSearch
    setDraftWebSearch(next)
    savePrefs(userId, { webSearch: next })
    if (conversationId) updateSettings.mutate({ conversationId, webSearch: next })
  }
  // Files: only what the selected model takes; text files go to any model as words.
  const accepts = useMemo(() => acceptsOf(modelById.get(modelId)), [modelById, modelId])
  const attachments = useAttachments(accepts)
  // Other conversations the message refers to: not files, nothing goes up.
  const [references, setReferences] = useState<ConversationReference[]>([])
  const [attaching, setAttaching] = useState(false)
  // A writing block's passage quoted for this conversation's next message ("提出修改请求").
  const allQuotes = useDocumentQuote((s) => s.quotes)
  const quotes = useMemo(() => allQuotes.filter((q) => q.conversationId === conversationId), [allQuotes, conversationId])
  const setQuote = useDocumentQuote((s) => s.set)
  const removeQuote = useDocumentQuote((s) => s.remove)
  const [listing, setListing] = useState(false)
  const openDocument = useDocumentScreen((s) => s.open)
  const documents = useConversationDocuments(conversationId)
  const subagents = useSubagents(conversationId)
  const openSubagents = useSubagentPanel((s) => s.open)

  // The browser (+ → 浏览器): the conversation's once opened; on a new chat a
  // draft until the first message makes one.
  const canBrowse = (features.data?.browser ?? false) && (modelById.get(modelId)?.toolCall ?? true)
  const [draftBrowser, setDraftBrowser] = useState(false)
  const browser = conversationId ? (conversation.data?.browser ?? false) : draftBrowser
  const pickBrowser = (next: boolean) => {
    if (conversationId) updateSettings.mutate({ conversationId, browser: next })
    else setDraftBrowser(next)
  }
  // Skills picked with / and deep research picked, for the message being written.
  const [pickedSkills, setPickedSkills] = useState<string[]>([])
  const [pickedResearch, setPickedResearch] = useState(false)
  const allowance = features.data?.deepResearch
  // Pictures picked with 「拿来改」 for this conversation's next message.
  const pictures = usePictureRefs((s) => pictureRefsOf(s, conversationId))
  const unpickPicture = usePictureRefs((s) => s.remove)
  // An answer opened to quote a passage of (AskSheet).
  const [quoting, setQuoting] = useState<string | null>(null)

  const choice = () => ({
    model: modelId || undefined,
    reasoningEffort: canThink ? effort : undefined,
    webSearch: canSearch ? webSearch : undefined,
    browser: canBrowse ? browser : undefined,
  })

  const turns = useMemo(
    () => buildTurns(messages.data?.items ?? [], live?.run ?? null, replacing, summary),
    [messages.data, live, replacing, summary],
  )
  const markOf = useModelMarks(useMemo(() => turns.map((turn) => (turn.kind === 'assistant' ? turnModel(turn) : null)), [turns]))
  const mode = useMemo(() => composerMode(turns), [turns])
  const revising = mode.kind === 'revise' ? mode.message : null
  const last = useMemo(() => regenerable(turns), [turns])

  const askingCallId = useMemo(() => pendingQuestion(turns, superseded), [turns, superseded])
  const asking = useMemo(() => askedQuestions(turns, askingCallId), [askingCallId, turns])
  const [dismissedCallId, setDismissedCallId] = useState<string | null>(null)

  // The deep research plan the last reply ended on, if nobody has decided on it
  // or written past it; and the one whose changes the composer is writing,
  // while it is still the one waiting.
  const planCallId = useMemo(() => pendingPlan(turns, superseded), [turns, superseded])
  const [revisingPlan, setRevisingPlan] = useState<{ callId: string; title: string } | null>(null)
  const editingPlan = revisingPlan && revisingPlan.callId === planCallId ? revisingPlan : null

  // What a message can ask for is not offered to the rewording of a refused one, nor to a plan's changes.
  const asksMore = !revising && !editingPlan
  const skillsOn = features.data?.skills === true && asksMore
  const availableSkills = useAvailableSkills(conversationId, skillsOn)
  const skillChoices = skillsOn
    ? {
        picked: pickedSkills,
        available: availableSkills.data,
        failed: availableSkills.isError,
        onRetry: () => void availableSkills.refetch(),
        onPick: (name: string) => setPickedSkills((current) => (current.includes(name) ? current : [...current, name])),
      }
    : undefined

  // Voice input, where the server offers it: what was said goes where the caret
  // was when the recording was finished, or at the end of the box.
  const speech = features.data?.speechInput
  const selection = useRef<{ start: number; end: number } | null>(null)
  const spot = useRef<{ start: number; end: number } | null>(null)
  const latestInput = useRef(input)
  useEffect(() => {
    latestInput.current = input
  })
  const sayProblem = (problem: DictationProblem | unknown) => {
    if (problem === 'denied') {
      Alert.alert(t('mobile.voice.denied-title'), t('mobile.voice.denied'), [
        { text: t('chat.voice.cancel'), style: 'cancel' },
        { text: t('mobile.voice.open-settings'), onPress: () => void Linking.openSettings() },
      ])
      return
    }
    // The web's words for these two speak of a browser.
    if (problem === 'unsupported') return toast.error(t('mobile.voice.unsupported'))
    const text = dictationErrorText(t, problem)
    toast.error(text === t('chat.voice.error.unsupported_audio') ? t('mobile.voice.unsupported') : text)
  }
  const voice = useDictation({
    maxSeconds: speech?.maxSeconds ?? 300,
    onFinishing: () => {
      spot.current = composer.current?.isFocused() ? selection.current : null
    },
    onText: (said) => {
      const end = latestInput.current.length
      const at = spot.current ?? { start: end, end }
      const next = insertDictation(latestInput.current, at.start, at.end, said)
      latestInput.current = next.value
      setInput(next.value)
      requestAnimationFrame(() => {
        composer.current?.focus()
        composer.current?.setSelection(next.caret, next.caret)
      })
    },
    onProblem: sayProblem,
  })

  // Whether this view is still on screen: a send under way when the reader
  // opened another conversation must not touch the view that replaced it.
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  // Something another app shared waits for a new chat (components/ShareInbox):
  // its words in the box, its files in the tray, once the models are known.
  const shared = useShared((s) => s.shared)
  const takeShared = useShared((s) => s.take)
  const takeShare = useEffectEvent(() => {
    const taken = takeShared()
    if (!taken) return
    if (taken.text) setInput((current) => (current ? `${current}\n${taken.text}` : taken.text))
    if (taken.files.length > 0) void attachments.add(taken.files)
  })
  const modelsKnown = Boolean(models.data)
  useEffect(() => {
    if (conversationId || !shared || !modelsKnown) return
    // A tick later: the box is filled after this render, not inside it.
    const timer = setTimeout(takeShare, 0)
    return () => clearTimeout(timer)
  }, [conversationId, shared, modelsKnown])

  // The message of a first send was shown under the empty key until the view
  // took the conversation as its own; now it is under the conversation's.
  useEffect(() => {
    if (conversationId) unpost('')
  }, [conversationId, unpost])

  // The refused message the composer was filled with, so that a person who
  // empties the box is not given its words back (chat-core/revise.ts).
  const filledFor = useRef<string | null>(null)
  const fillRevision = useEffectEvent(() => {
    const next = reviseDraft(mode, input, filledFor.current)
    filledFor.current = next.handled
    if (next.fill !== null) setInput(next.fill)
  })
  useEffect(() => {
    fillRevision()
  }, [revising?.id])

  // The model at its cap: said, and nothing sent. Asked afresh first - the cap may have been raised.
  const capacityRefused = useCallback(async () => {
    if (!modelById.get(modelId)?.atCapacity) return false
    const fresh = await freshModels(queryClient).catch(() => undefined)
    if (!fresh?.find((m) => m.id === modelId)?.atCapacity) return false
    toast.error(t('chat.send-error.model_capacity_reached'))
    return true
  }, [modelById, modelId, queryClient, t])

  // A message sent rises out of the box to its place (Rise.tsx).
  const { flight, message: risen, launch } = useRise(Boolean(outgoing), dock, () => contentOf(list.current?.getNativeScrollRef()))

  const toEnd = () => list.current?.scrollToOffset({ offset: 0, animated: true })

  const decidePlan = (callId: string, decision: 'start' | 'revise' | 'cancel', feedback?: string, onFailed?: () => void) => {
    toEnd()
    researchPlan.mutate({ callId, decision, feedback, model: modelId || undefined, reasoningEffort: canThink ? effort : undefined }, { onError: () => onFailed?.() })
  }
  const planActions: PlanActions = {
    callId: planCallId,
    busy: researchPlan.isPending,
    editing: editingPlan?.callId ?? null,
    onStart: (callId) => decidePlan(callId, 'start'),
    onCancel: (callId) => decidePlan(callId, 'cancel'),
    onEdit: (callId, title) => {
      setRevisingPlan({ callId, title })
      composer.current?.focus()
    },
  }

  const handleSend = async () => {
    const typed = input.trim()
    if (!typed) return
    // What to change in the plan being revised: its answer, not a message.
    if (editingPlan && !revising) {
      if (working) return
      setInput('')
      setRevisingPlan(null)
      decidePlan(editingPlan.callId, 'revise', typed, () => {
        setInput((current) => current || typed)
        setRevisingPlan((current) => current ?? editingPlan)
      })
      return
    }
    // A quoted passage goes in front (chat-core/document-selection), unless
    // this is the rewording of a refused message, which keeps its own words.
    const quoted = quotes.length > 0 && !revising ? quotes : null
    const skills = revising ? [] : pickedSkills
    const research = !revising && pickedResearch && Boolean(allowance)
    if (attachments.uploading) return toast.info(t('chat.file.wait'))
    if (attachments.failed) return toast.error(t('chat.file.failed'))
    const now = useChatStore.getState()
    if (working || createConversation.isPending || now.outbox[conversationId ?? ''] || (conversationId && isRunning(now.live[conversationId]))) return
    if (await capacityRefused()) return
    const attachmentIds = attachments.ids
    const referred = references
    const conversationIds = referred.map((r) => r.conversationId)
    const pictured = conversationId && !revising ? usePictureRefs.getState().take(conversationId) : []
    // In front of the words, in the order the web has them (chat-core/user-message.ts).
    const content = skillMessage(
      skills,
      imageRefMessage(pictured.map((p) => p.handle), quoted ? quoteMessage(quoted, typed) : typed),
      research,
    )
    // Back in the box when the send fails, unless others were chosen meanwhile.
    const referBack = () => {
      setReferences((current) => (current.length > 0 ? current : referred))
      setPickedSkills((current) => (current.length > 0 ? current : skills))
      if (research) setPickedResearch(true)
      if (conversationId && pictured.length > 0) usePictureRefs.getState().restore(conversationId, pictured)
      if (quoted) useDocumentQuote.setState((s) => (s.quotes.some((q) => q.conversationId === conversationId) ? s : { quotes: quoted }))
    }
    setInput('')
    setReferences([])
    if (!revising) {
      setPickedSkills([])
      setPickedResearch(false)
    }
    // Out of the box at once, as the text is: the message shows them now.
    const taken = attachments.take()
    const item = {
      content,
      attachments: taken
        .filter((file) => file.id)
        .map((file) => ({
          id: file.id!,
          filename: file.name,
          contentType: file.kind === 'image' ? 'image/*' : file.kind === 'pdf' ? 'application/pdf' : TEXT_TYPE,
          size: file.size,
          url: file.preview ?? '',
        })),
      references: referred,
    }
    if (quoted) setQuote(null)
    const giveBack = () => {
      setInput((current) => current || typed)
      attachments.restore(taken)
      referBack()
    }
    toEnd()

    if (conversationId && revising) {
      // The refused message is reworded, not followed: an edit of it, which
      // takes the files in the box with it.
      editMessage.mutate(
        { messageId: revising.id, content, attachments: item.attachments, references: referred, attachmentIds, conversationIds, ...choice() },
        { onSuccess: () => attachments.release(taken), onError: giveBack },
      )
      return
    }
    launch(turns.findLast((turn) => turn.kind === 'user')?.key ?? '')
    if (conversationId) {
      post(conversationId, item)
      sendMessage.mutate(
        { content, attachmentIds, conversationIds, ...choice() },
        {
          onSuccess: () => attachments.release(taken),
          onError: () => {
            unpost(conversationId)
            giveBack()
          },
        },
      )
      return
    }

    // No conversation yet: make one, take it as this view's own at once, and
    // send to it; the address follows once the server has answered.
    post('', item)
    let created
    try {
      created = await createConversation.mutateAsync({
        ...(modelId ? { model: modelId } : {}),
        ...(canThink && effort !== 'auto' ? { reasoningEffort: effort } : {}),
        ...(canSearch && !webSearch ? { webSearch: false } : {}),
        ...(canBrowse && browser ? { browser: true } : {}),
        ...(temporaryChat ? { temporary: true } : {}),
      })
    } catch {
      unpost('', item)
      if (!alive.current) return
      giveBack()
      toast.error(t('chat.send-error.generic'))
      return
    }
    const madeId = created.id
    setTemporaryChat(false)
    post(madeId, item)
    if (alive.current) onCreated(madeId)
    else unpost('', item)
    try {
      await sendMessage.mutateAsync({ conversationId: madeId, content, attachmentIds, conversationIds, ...choice() })
    } catch (error) {
      // Refused before anything was written: the conversation was made for
      // this message alone, so it goes, and this is the new chat again.
      const wroteNothing = startWroteNothing(error)
      if (wroteNothing) deleteConversation.mutate(madeId)
      if (!alive.current) return
      // Uploads the server says it cannot use would only be refused again.
      const usable = returnableFiles(error, taken)
      attachments.release(taken.filter((file) => !usable.includes(file)))
      attachments.restore(usable)
      referBack()
      setInput((current) => current || typed)
      if (wroteNothing) {
        // Still the temporary chat it was: sent again, it must not be an ordinary one.
        if (temporaryChat) setTemporaryChat(true)
        onRemoved(madeId)
      } else onSettled(madeId)
      return
    }
    attachments.release(taken)
    if (alive.current) onSettled(madeId)
  }

  // A choice picked in the last answer (GenUI Choices): sent as the reader's
  // next message, leaving whatever is in the composer where it is.
  const handlePick = async (content: string) => {
    if (!conversationId || revising) return
    const now = useChatStore.getState()
    if (working || now.outbox[conversationId] || isRunning(now.live[conversationId])) return
    if (await capacityRefused()) return
    const item = { content, attachments: [] }
    toEnd()
    launch(turns.findLast((turn) => turn.kind === 'user')?.key ?? '')
    post(conversationId, item)
    sendMessage.mutate(
      { content, ...choice() },
      {
        onError: () => {
          unpost(conversationId, item)
          setInput((current) => current || content)
        },
      },
    )
  }

  // What was sent after each reply, for its Choices to mark the choice it was.
  const sentAfter = useMemo(() => sentAfterReplies(turns, outgoing?.content), [outgoing, turns])
  const canPick = !working && !outgoing && !revising
  const images = useMemo(() => (conversationId ? proxiedImages(conversationId) : () => null), [conversationId])

  const handleRegenerate = () => {
    if (!last) return
    toEnd()
    regenerate.mutate({ inputId: last.inputId, ...choice() })
  }
  const editQuestion = (message: Message, content: string) => {
    toEnd()
    editMessage.mutate({ messageId: message.id, content, attachments: message.attachments ?? [], references: message.references, ...choice() })
  }
  const handleAnswer = (callId: string, answers: AskAnswer[]) => {
    toEnd()
    answerQuestion.mutate({ callId, answers, ...choice() })
  }

  // "Today" and "yesterday" are from when the view opened.
  const [openedAt] = useState(() => Date.now())

  // The transcript, newest first for the inverted list: where the person picked
  // the conversation up again after a pause, a time above their message (as
  // the model is told it); where the context was compressed, a line.
  const rows = useMemo(() => {
    const out: Row[] = []
    const gaps = timeGaps(turns)
    for (const turn of turns) {
      const gap = gaps.get(turn.key)
      if (gap !== undefined) {
        const label = gapLabel(gap, Math.max(openedAt, gap), i18n.language, { today: t('chat.time-gap.today'), yesterday: t('chat.time-gap.yesterday') })
        out.push({ key: `${turn.key}:gap`, kind: 'divider', label })
      }
      out.push({ key: turn.key, kind: 'turn', turn })
      if (turn.after) out.push({ key: `${turn.key}:compaction`, kind: 'divider', label: t('chat.compaction.divider'), compaction: true })
    }
    if (replacing && !outgoing) out.push({ key: 'pending', kind: 'pending' })
    if (outgoing) out.push({ key: 'outbox', kind: 'outbox' }, { key: 'outbox-reply', kind: 'pending' })
    return out.reverse()
  }, [turns, replacing, outgoing, t, i18n.language, openedAt])

  const isEmpty = !outgoing && (!conversationId || (!messages.isPending && turns.length === 0))
  const runId = live?.run?.run.status === 'running' ? live.run.run.id : undefined

  const nav = useTurnNavigation(list, rows, turns)
  // As the web: an administrator, with the server recording traces, and nothing of a temporary chat.
  const traceable = Boolean(conversationId) && !temporaryMode && user?.role === 'admin' && features.data?.requestTraces === true
  const [tracing, setTracing] = useState(false)

  // The newest message of the person's, what answers it, and all before them.
  const newest = rows.findIndex((row) => row.kind === 'outbox' || (row.kind === 'turn' && row.turn.kind === 'user'))
  const renderRow = (info: { item: Row; index: number }) => {
    const role: RiseRole = info.index === newest ? 'sent' : info.index < newest ? 'reply' : 'before'
    return (
      // The navigator finds its way by where each row stands.
      <View ref={nav.row(info.item.key)} collapsable={false}>
        <Rise role={role} of={rows[newest]?.key ?? ''} flight={flight} at={info.item.kind === 'outbox' ? risen : undefined}>
          {renderContent(info)}
        </Rise>
      </View>
    )
  }

  const renderContent = ({ item, index }: { item: Row; index: number }) => {
    if (item.kind === 'divider') {
      // Taking the compression back is not offered under a run: it would change
      // the context in the middle of the run's tool loop.
      const undo =
        item.compaction && !working && !outgoing
          ? { label: t('chat.compaction.undo'), onPress: () => undoCompaction.mutate(), busy: undoCompaction.isPending }
          : undefined
      return <Divider label={item.label} action={undo} />
    }
    if (item.kind === 'pending') return <PendingReply modelId={modelId} model={modelById.get(modelId)} />
    if (item.kind === 'outbox') return outgoing ? <UserBubble message={outgoing} /> : null
    const turn = item.turn
    if (turn.kind === 'user') {
      const refused = turn.message.status === 'blocked'
      return (
        <UserBubble
          message={turn.message}
          refused={refused}
          onEdit={!working && !outgoing && turn.message.id !== revising?.id ? (content) => editQuestion(turn.message, content) : undefined}
          // Once the keyboard is up, the field is brought to the middle of what is left: the list
          // runs on past the top of the screen by the keyboard's height.
          onEditStart={() =>
            whenKeyboardUp((height) =>
              // A tick later, the row as tall as its editor.
              requestAnimationFrame(() => list.current?.scrollToIndex({ index, viewPosition: 0.5, viewOffset: -height / 2, animated: true })),
            )
          }
        />
      )
    }
    // Sub-agents' reports, delivered while the conversation was idle: a line
    // each, and the reply they started below.
    if (turn.kind === 'reports') return <SubagentReportLines conversationId={turn.message.conversationId} notices={turn.notices} />
    if (turn.kind === 'refusal') return <RefusedReply modelId={modelId} model={modelById.get(modelId)} refusal={refusals[turn.message.id]} />
    const id = turnModel(turn) ?? modelId
    const choices: ChoicesActions =
      turn === last?.answer && canPick
        ? { next: sentAfter.get(turn.key)?.next, pick: (message) => void handlePick(message) }
        : (sentAfter.get(turn.key) ?? NO_CHOICES)
    return (
      <ChoicesContext.Provider value={choices}>
        <Reply
          turn={turn}
          modelId={id}
          model={markOf(id)}
          askingCallId={askingCallId}
          plan={planActions}
          onOpenQuestion={() => setDismissedCallId(null)}
          onRegenerate={turn === last?.answer && !working && !outgoing ? handleRegenerate : undefined}
          onQuote={conversationId && !revising ? setQuoting : undefined}
        />
      </ChoicesContext.Provider>
    )
  }

  const handWatch = useHandWatch()
  const offset = useRef(0)
  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    offset.current = event.nativeEvent.contentOffset.y
    setShowJump(event.nativeEvent.contentOffset.y > BOTTOM_SLACK)
  }
  // What the reader is using stays under the finger as the answer around it
  // changes (keep-in-place.ts).
  const [anchor, setAnchor] = useState<number | null>(null)
  const letGo = useRef<ReturnType<typeof setTimeout>>(undefined)
  const keepInPlace = useMemo(
    () => ({
      // Drawn already: the list learns its new length before the part reports
      // its new height, but has not laid it out yet, and a scroll now would
      // stop at the old end, so it waits a frame.
      shift: (delta: number) => {
        if (Math.abs(delta) < 1) return
        requestAnimationFrame(() => {
          offset.current = Math.max(0, offset.current + delta)
          list.current?.scrollToOffset({ offset: offset.current, animated: false })
        })
      },
      // The native list holds the row above still, moving in the same frame as
      // what pushes it, all through the part's opening. It has to know which
      // row before the change is made: hence the wait.
      hold: (at: unknown, change: () => void) => {
        const above = rowAbove(at, list.current?.getNativeScrollRef())
        if (above === null) return change()
        clearTimeout(letGo.current)
        setAnchor(above)
        requestAnimationFrame(() => requestAnimationFrame(change))
        letGo.current = setTimeout(() => setAnchor(null), UNFOLD_MS + 240)
      },
    }),
    [],
  )
  useEffect(() => () => clearTimeout(letGo.current), [])

  // Until the server has named it, a conversation has no title worth a line here.
  const named = conversation.data?.title?.trim()
  const title = !isEmpty && named && named !== DEFAULT_TITLE ? named : null
  const temporarySwitch = !conversationId && isEmpty
  const headerButtons = 1 + (subagents.data?.items.length ? 1 : 0) + (documents.data?.length ? 1 : 0) + (temporarySwitch ? 1 : 0)
  const titleInset = 8 + 44 * headerButtons + 8
  const showQuestion = asking && dismissedCallId !== asking.callId
  // Chips for what was picked. The open browser's stands over the box at rest
  // too, as it stays open from one message to the next.
  const tokens: Token[] = []
  if (asksMore && canBrowse && browser) {
    tokens.push({ key: 'browser', label: t('chat.browser.token'), Icon: AppWindow, removeLabel: t('chat.browser.close'), onRemove: () => pickBrowser(false) })
  }
  if (asksMore && pickedResearch && allowance) {
    tokens.push({ key: 'research', label: t('chat.research.token'), Icon: Telescope, removeLabel: t('chat.research.remove'), onRemove: () => setPickedResearch(false) })
  }
  if (skillsOn) {
    for (const name of pickedSkills) {
      tokens.push({
        key: `skill:${name}`,
        label: name,
        Icon: BookOpen,
        removeLabel: t('chat.skills.remove', { name }),
        onRemove: () => setPickedSkills((current) => current.filter((n) => n !== name)),
      })
    }
  }
  const shownPictures = revising ? [] : pictures
  const hasTray =
    Boolean(editingPlan) ||
    (!revising && quotes.length > 0) ||
    attachments.items.length > 0 ||
    references.length > 0 ||
    shownPictures.length > 0 ||
    tokens.some((token) => token.key !== 'browser')
  const dictating = voice.state === 'recording' || voice.state === 'transcribing'
  // A question's panel takes the box's place: what was being said is finished into it.
  const putAway = useEffectEvent(() => {
    if (voice.state === 'recording') void voice.finish()
    else if (voice.state === 'starting') voice.cancel()
  })
  useEffect(() => {
    if (showQuestion) putAway()
  }, [showQuestion])
  // The message box is open: two lines and its tools.
  const writing = !showQuestion && (focused || choosing !== null || input.trim().length > 0 || Boolean(revising) || hasTray || dictating)
  // What stands on the foot of the page, open and folded up: known from the last
  // time, the transcript makes room for the one in the same frame as it is drawn.
  const [heights, setHeights] = useState({ open: 0, shut: 0 })
  const dockHeight = (writing ? heights.open || heights.shut : heights.shut || heights.open) + resting
  const box = useRef<ComponentRef<typeof View>>(null)
  const measureBox = () => {
    const height = box.current?.getBoundingClientRect().height
    const shape = writing ? 'open' : 'shut'
    if (height && height !== heights[shape]) setHeights({ ...heights, [shape]: height })
  }
  const measureNow = useEffectEvent(measureBox)
  useLayoutEffect(() => measureNow(), [writing])

  return (
    <View style={[styles.page, { backgroundColor: colors.bg }]}>
    <KeyboardAvoidingView behavior="padding" style={styles.page}>
      {/* What the effort slider blurs: on Android a blur sees only the view it is given. */}
      <BlurTargetView ref={page} style={[styles.page, { backgroundColor: colors.bg }]}>
      {/* Its one child, always the same view: expo-blur passes the target's children on to a view of
          its own, and a direct child appearing or being flattened away put the two out of step (a crash). */}
      <View collapsable={false} style={styles.page}>
      {/* Over the transcript, which runs on under it as it does under the composer: no bar, only the
          page's own colour thinning out, so the text is gone before it reaches the buttons and the clock. */}
      <View style={[styles.header, { paddingTop: insets.top, height: headerHeight }]} pointerEvents="box-none">
        <EdgeVeil edge="top" solid={insets.top + 40} fade={44} color={colors.bg} />
        <HeaderIcon onPress={onOpenDrawer} label={t('chat.sidebar.open')}>
          <MenuIcon color={colors.text} />
        </HeaderIcon>
        <View style={styles.fill} pointerEvents="none" />
        {/* In the middle of the screen, not of what the buttons leave: as far from the left as the
            buttons on the right take. It comes in once the conversation has been named. */}
        {temporaryMode && (conversationId || !isEmpty) ? (
          // The mark of a temporary chat, where a title would be, and the way out of it.
          <View style={[styles.temporary, { top: insets.top, left: titleInset, right: titleInset }]} pointerEvents="box-none">
            <Pressable
              hitSlop={8}
              onPress={() => {
                setTemporaryChat(false)
                onNewChat()
              }}
              accessibilityRole="button"
              accessibilityLabel={t('chat.temporary.exit')}
              style={[styles.temporaryPill, { backgroundColor: colors.accent }]}
            >
              <Ghost size={15} color={colors.accentFg} />
              <Text style={[styles.temporaryText, { color: colors.accentFg }]} numberOfLines={1}>
                {t('chat.temporary.label')}
              </Text>
              <X size={14} color={colors.accentFg} />
            </Pressable>
          </View>
        ) : title ? (
          <NavigatorTitle title={title} top={insets.top} inset={titleInset} onPress={nav.show} />
        ) : null}
        {subagents.data?.items.length ? (
          <HeaderIcon onPress={() => conversationId && openSubagents(conversationId)} label={t('subagents.open')}>
            <Workflow size={21} color={colors.text} />
          </HeaderIcon>
        ) : null}
        {documents.data?.length ? (
          <HeaderIcon onPress={() => setListing(true)} label={t('document.menu.open', { count: documents.data.length })}>
            <NotebookPen size={21} color={colors.text} />
          </HeaderIcon>
        ) : null}
        {temporarySwitch ? (
          // Filled while on, so it cannot be left on unseen.
          <Press
            onPress={() => setTemporaryChat(!temporaryChat)}
            scale={0.94}
            accessibilityRole="switch"
            accessibilityState={{ checked: temporaryChat }}
            accessibilityLabel={t('chat.temporary.label')}
            accessibilityHint={t(temporaryChat ? 'chat.temporary.on-hint' : 'chat.temporary.off-hint')}
            style={styles.switch}
          >
            {/* Made afresh as it changes: given its ground later, the view would draw it square. */}
            <View key={String(temporaryChat)} style={[styles.switchMark, temporaryChat && { backgroundColor: colors.accent }]}>
              <Ghost size={21} color={temporaryChat ? colors.accentFg : colors.text} />
            </View>
          </Press>
        ) : null}
        <HeaderIcon onPress={onNewChat} label={t('chat.search.new-chat')}>
          <SquarePen size={22} color={colors.text} />
        </HeaderIcon>
      </View>

      {isEmpty ? (
        <Animated.View key="welcome" exiting={FadeOut.duration(200)} style={styles.fill}>
        <Welcome
          writing={writing}
          top={headerHeight}
          temporary={temporaryMode}
          onStart={(prompt) => {
            setInput(prompt)
            composer.current?.focus()
          }}
        />
        </Animated.View>
      ) : (
        <KeepInPlace.Provider value={keepInPlace}>
        <ImageSource.Provider value={images}>
          {/* Runs on under the composer, which floats over its foot: what is
              below the box and around it is the transcript, not a bar. */}
          <Animated.View style={[styles.transcriptRoom, transcriptFoot]}>
            <GestureDetector gesture={handWatch}>
            <FlatList
              ref={list}
              // As tall as the page whatever the keyboard takes, standing on the foot of what is
              // left: Android scrolls a list that changes height to show all of what has the focus
              // in it, such as the words tapped to put the keyboard away.
              style={[styles.list, { height: pageHeight }]}
              data={rows}
              inverted
              keyExtractor={(row) => row.key}
              renderItem={renderRow}
              // Inverted: the top padding is the end of the transcript, kept clear of the composer.
              contentContainerStyle={[styles.transcript, { paddingTop: 16 + dockHeight, paddingBottom: 16 + headerHeight }]}
              ItemSeparatorComponent={Gap}
              keyboardDismissMode="interactive"
              keyboardShouldPersistTaps="handled"
              // Nor does it go to what takes the focus: that may be words the reader only
              // tapped beside, or the first in the list once the message box gives it up.
              scrollsChildToFocus={false}
              onScroll={onScroll}
              onScrollBeginDrag={nav.cancel}
              // A reply's steps folded up may leave nothing to scroll: the list is at its end then
              // without having said so.
              onContentSizeChange={(_, height) => {
                if (height - pageHeight <= BOTTOM_SLACK) setShowJump(false)
              }}
              scrollEventThrottle={64}
              // At the end, nothing is held: the inverted list's end is offset 0,
              // and a growing answer stays in view by itself. Scrolled up, what
              // the reader looks at is held where it is while the answer grows.
              maintainVisibleContentPosition={anchor !== null ? { minIndexForVisible: anchor } : showJump ? { minIndexForVisible: 0 } : undefined}
              // Rows are counted among the native views (rowAbove), so none that is drawn is taken out.
              removeClippedSubviews={false}
              // Past the oldest row, so there is always one above to hold by.
              ListFooterComponent={OldestEdge}
              onEndReached={() => {
                if (messages.hasNextPage && !messages.isFetchingNextPage) void messages.fetchNextPage()
              }}
              onEndReachedThreshold={0.5}
              onScrollToIndexFailed={(info) => list.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: true })}
            />
            </GestureDetector>
            <EdgeVeil edge="bottom" solid={Math.max(0, dockHeight - 48)} fade={64} color={colors.bg} />
            {showJump ? <JumpButton bottom={12 + dockHeight} onPress={toEnd} /> : null}
          </Animated.View>
          <View style={styles.fill} pointerEvents="none" />
        </ImageSource.Provider>
        </KeepInPlace.Provider>
      )}

      <Animated.View ref={dock} style={[styles.dock, dockSpace]} pointerEvents="box-none">
        <View ref={box} style={styles.box} pointerEvents="box-none" onLayout={measureBox}>
        {showQuestion ? (
          <AskUserDock
            key={asking.callId}
            questions={asking.questions}
            busy={answerQuestion.isPending}
            onAnswer={(answers) => handleAnswer(asking.callId, answers)}
            onDismiss={() => setDismissedCallId(asking.callId)}
          />
        ) : (
          <Composer
            value={input}
            onChange={setInput}
            onSend={() => void handleSend()}
            onStop={runId ? () => cancelRun.mutate(runId) : undefined}
            busy={working || createConversation.isPending}
            revising={Boolean(revising)}
            model={modelById.get(modelId)}
            effort={canThink ? effort : undefined}
            // The keyboard stays up under the slider, which stands just above it.
            onPickModel={startChoosing}
            open={writing}
            onFocusChange={setFocused}
            input={composer}
            onSelect={(next) => {
              selection.current = next
            }}
            placeholder={
              editingPlan && !revising
                ? t('chat.research.revise-placeholder')
                : quotes[0] && !revising
                  ? t(quotes[0].documentId ? 'document.quote-placeholder' : 'chat.quote-placeholder')
                  : undefined
            }
            skills={skillChoices}
            voice={
              speech
                ? { state: voice.state, meter: voice.meter, onStart: () => void voice.start(), onFinish: () => void voice.finish(), onCancel: voice.cancel }
                : undefined
            }
            onAttach={() => setAttaching(true)}
            meter={conversationId ? <ContextMeter conversationId={conversationId} limit={modelById.get(modelId)?.contextLimit} /> : null}
            tray={
              <>
              {editingPlan ? <PlanRevising title={editingPlan.title} onStop={() => setRevisingPlan(null)} /> : null}
              {/* One across the box; several in a row, so the box does not grow by each. */}
              {!revising && quotes.length > 0 ? (
                <ScrollView horizontal scrollEnabled={quotes.length > 1} contentContainerStyle={styles.quotes} showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
                  {quotes.map((quote, i) => (
                    <View key={i} style={{ width: quotes.length > 1 ? QUOTE_WIDTH : quoteRoom }}>
                      <QuoteCard title={quote.title || undefined} passage={quote.passage} onRemove={() => removeQuote(allQuotes.indexOf(quote))} />
                    </View>
                  ))}
                </ScrollView>
              ) : null}
              <AttachmentTray
                tokens={tokens}
                pictures={shownPictures}
                onUnpickPicture={(handle) => conversationId && unpickPicture(conversationId, handle)}
                items={attachments.items}
                references={references}
                onRemove={attachments.remove}
                onUnrefer={(id) => setReferences((current) => current.filter((r) => r.conversationId !== id))}
              />
              </>
            }
          />
        )}
        </View>
      </Animated.View>
      </View>
      </BlurTargetView>
      <DocumentScreen />
      <SubagentPanel />
      <TurnNavigator
        {...nav.sheet}
        loading={messages.isPending}
        failed={messages.isError}
        onRetry={() => void messages.refetch()}
        hasOlder={messages.hasNextPage}
        loadingOlder={messages.isFetchingNextPage}
        olderFailed={messages.isFetchNextPageError}
        onLoadOlder={() => void messages.fetchNextPage()}
        onOpenTrace={traceable ? () => setTracing(true) : undefined}
      />
      {tracing && traceable ? <TraceScreen conversationId={conversationId!} running={isRunning(live)} onClose={() => setTracing(false)} /> : null}
      <Sheet open={listing} onClose={() => setListing(false)} title={t('document.menu.heading')}>
        {(documents.data ?? []).map((item) => (
          <SheetOption
            key={item.id}
            label={item.title}
            onPress={() => {
              setListing(false)
              openDocument(item.id)
            }}
          />
        ))}
      </Sheet>
      <AttachMenu
        open={attaching}
        onClose={() => setAttaching(false)}
        onFiles={(files) => void attachments.add(files)}
        canImages={accepts.image}
        // A message refers to at most five other conversations, as the server holds it to.
        onRefer={(reference) =>
          setReferences((current) => {
            if (current.some((r) => r.conversationId === reference.conversationId)) return current
            if (current.length >= MAX_REFERENCES) {
              toast.error(t('chat.attach.too-many'))
              return current
            }
            return [...current, reference]
          })
        }
        referred={references.map((r) => r.conversationId)}
        current={conversationId}
        web={canSearch ? { on: webSearch, onToggle: toggleWebSearch } : undefined}
        skills={skillChoices}
        research={
          allowance && asksMore && !pickedResearch ? { ...allowance, onPick: () => setPickedResearch(true) } : undefined
        }
        onOpenBrowser={canBrowse && asksMore && !browser ? () => pickBrowser(true) : undefined}
      />
      <AskSheet
        text={quoting}
        onClose={() => setQuoting(null)}
        onAsk={(passage) => {
          if (conversationId) addAnswerQuote(conversationId, passage)
          setQuoting(null)
          setTimeout(() => composer.current?.focus(), REFOCUS_MS)
        }}
      />
      <ModelSheet open={choosing === 'model'} onClose={closeModels} models={available} modelId={modelId} onPick={pickModel} />
    </KeyboardAvoidingView>
      {/* Outside the KeyboardAvoidingView, over the whole screen; it keeps clear of the keyboard itself. */}
      <EffortSlider
        open={choosing === 'effort'}
        levels={effortLevels}
        value={effort}
        onPick={pickEffort}
        model={modelById.get(modelId)?.name ?? modelId}
        onModel={() => setChoosing('model')}
        onClose={closeEffort}
        blurTarget={page}
      />
    </View>
  )
}

/** What the list scrolls, whose height is the transcript's. */
const contentOf = (scroll: unknown) => (scroll as { children?: ArrayLike<unknown> } | null | undefined)?.children?.[0]

/** After the models have gone down, in ms, before the keyboard is asked back: sooner, Android ignores it. */
const REFOCUS_MS = 420

/** A quote's card, where there are several. */
const QUOTE_WIDTH = 240

/** Conversations one message may refer to (the server's limit, `too_many_references`). */
const MAX_REFERENCES = 5

const Gap = () => <View style={styles.gap} />
/** Past the oldest row; as tall as the keyboard, by which the list runs on past the top of the screen. */
function OldestEdge() {
  const keyboard = useReanimatedKeyboardAnimation()
  const insets = useSafeAreaInsets()
  // Less what `transcriptFoot` takes the list down by.
  const room = useAnimatedStyle(() => ({ height: Math.max(0, -keyboard.height.value - (insets.bottom + 2) * keyboard.progress.value) }))
  return <Animated.View collapsable={false} style={room} />
}

/** A reply's Choices when the view offers them nothing. */
const NO_CHOICES: ChoicesActions = {}

const styles = StyleSheet.create({
  page: { flex: 1 },
  fill: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingBottom: HEADER - 44, zIndex: 1 },
  // At least the list's height, its rows at the end - the top, in an inverted list - so a short
  // conversation reads from the top down, under the header, rather than sitting on the composer.
  transcript: { flexGrow: 1, justifyContent: 'flex-end', paddingHorizontal: 20, paddingVertical: 16 },
  // The whole page, under the header and the box alike.
  transcriptRoom: { position: 'absolute', top: 0, left: 0, right: 0 },
  list: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  temporary: { position: 'absolute', height: 44, alignItems: 'center', justifyContent: 'center' },
  temporaryPill: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 30, maxWidth: '100%', paddingHorizontal: 12, borderRadius: 15 },
  temporaryText: { flexShrink: 1, fontSize: 14, fontWeight: '600' },
  switch: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  switchMark: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  gap: { height: 26 },
  quotes: { gap: 8 },
  dock: { paddingHorizontal: 12 },
  box: { paddingTop: 6 },
})
