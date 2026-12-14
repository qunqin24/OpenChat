import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { ArrowDown } from 'lucide-react'
import { Fragment, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { type ConversationReference, type Message } from '@openchat/api-client'
import { chatModelsQueryOptions, useModelMarks } from '@/hooks/use-chat-models'
import { useChatComposerPrefs } from '@/hooks/use-chat-composer-prefs'
import { useChatSidePanels } from '@/hooks/use-chat-side-panels'
import { useCompaction, useUndoCompaction } from '@/hooks/use-compaction'
import { useConversationEvents } from '@/hooks/use-conversation-events'
import { useConversation, useCreateConversation, useDeleteConversation } from '@/hooks/use-conversations'
import { useAttachments } from '@/hooks/use-attachments'
import { useFileDrop } from '@/hooks/use-file-drop'
import { useMessages } from '@/hooks/use-messages'
import {
  useAnswerQuestion,
  useResearchPlan,
  useCancelRun,
  useEditMessage,
  useRegenerate,
  useSendMessage,
} from '@/hooks/use-send-message'
import { useAvailableSkills } from '@/hooks/use-skills'
import { useTranscriptScroll } from '@/hooks/use-transcript-scroll'
import { useSession } from '@/features/auth/use-auth'
import { API_BASE_URL } from '@/lib/api'
import { cn } from '@/lib/utils'
import { acceptAttribute, TEXT_TYPE } from '@openchat/chat-core/attachments'
import type { AskAnswer } from '@openchat/chat-core/ask-user'
import { answerQuote, quoteMessage } from '@openchat/chat-core/document-selection'
import { imageRefMessage } from '@openchat/chat-core/image-ref'
import { pictureSrc } from '@openchat/chat-core/image-tool'
import { turnOutline } from '@openchat/chat-core/outline'
import { composerMode, reviseDraft } from '@openchat/chat-core/revise'
import { isRunning, type LiveRun } from '@openchat/chat-core/run-state'
import { skillMessage } from '@openchat/chat-core/skill-mention'
import { returnableFiles, startWroteNothing } from '@openchat/chat-core/start-failure'
import { gapLabel, timeGaps } from '@openchat/chat-core/time-gap'
import { displayTitle } from '@openchat/chat-core/titles'
import { askedQuestions, buildTurns, pendingPlan, pendingQuestion, regenerable, sentAfterReplies } from '@openchat/chat-core/transcript'
import { useChatStore } from '@/stores/chat-store'
import { useDocumentQuote } from '@/stores/document-quote-store'
import { usePictureRefs } from '@/stores/picture-ref-store'
import AskSelection from './AskSelection'
import AskUserDock from './AskUserDock'
import { SidebarToggle } from './ChatShell'
import { ChatSidePanels } from './ChatSidePanels'
import CompactionDivider from './CompactionDivider'
import Composer from './Composer'
import ContextMeter from './ContextMeter'
import DocumentsMenu from './DocumentsMenu'
import { DropOverlay } from './DropOverlay'
import { ChoicesContext, type ChoicesActions } from './genui/choices-context'
import { ImageSource, proxiedImages } from './genui/image-source'
import { LinkPreviews } from './link-preview'
import { AssistantTurn, PendingReply, RefusedReply, UserMessage, type PlanActions } from './MessageItem'
import ModelPicker from './ModelPicker'
import { SubagentReportLines } from './SubagentLines'
import SubagentsButton from './SubagentsButton'
import SubagentSummary from './SubagentSummary'
import { TemporaryBar, TemporaryToggle } from './TemporaryChat'
import ThinkingPicker from './ThinkingPicker'
import { TurnNavigator } from './TurnNavigator'
import WebSearchToggle from './WebSearchToggle'
import Welcome, { WelcomeStarters } from './Welcome'

const EMPTY_TOOLS: LiveRun['tools'] = {}
const EMPTY_PROGRESS: LiveRun['progress'] = {}
const EMPTY_FRESH: string[] = []

/** A reply's Choices when the page offers them nothing (genui/choices.tsx). */
const NO_CHOICES: ChoicesActions = {}

interface ChatViewProps {
  /** The conversation shown; none on the new-chat screen. */
  conversationId?: string
  /**
   * The first message of a new chat made a conversation, which this page shows
   * from now on (ChatPage). The address follows when the server has answered.
   */
  onCreated: (conversationId: string) => void
  /**
   * The conversation made for the first message was removed, the server having
   * refused the message before writing anything: this is the new-chat screen again.
   */
  onRemoved: (conversationId: string) => void
}

export function ChatView({ conversationId, onCreated, onRemoved }: ChatViewProps) {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const [input, setInput] = useState('')

  const conversation = useConversation(conversationId ?? '')
  const messages = useMessages(conversationId ?? '')
  const createConversation = useCreateConversation()
  const sendMessage = useSendMessage(conversationId ?? '')
  const cancelRun = useCancelRun(conversationId ?? '')
  const regenerate = useRegenerate(conversationId ?? '')
  const editMessage = useEditMessage(conversationId ?? '')
  const answerQuestion = useAnswerQuestion(conversationId ?? '')
  const researchPlan = useResearchPlan(conversationId ?? '')
  const summary = useCompaction(conversationId)
  const undoCompaction = useUndoCompaction(conversationId ?? '')

  // Attaches to whatever this conversation is running — including a run that
  // kept going while the page was closed — and follows it.
  useConversationEvents(conversationId)

  const live = useChatStore((s) => (conversationId ? s.live[conversationId] : undefined))
  const outgoing = useChatStore((s) => s.outbox[conversationId ?? ''])
  const post = useChatStore((s) => s.post)
  const unpost = useChatStore((s) => s.unpost)
  // What the responses that refused sends in this page said (the strike warning),
  // by the refused message.
  const refusals = useChatStore((s) => s.refusals)
  const deleteConversation = useDeleteConversation()
  const temporaryChat = useChatStore((s) => s.temporaryChat)
  const setTemporaryChat = useChatStore((s) => s.setTemporaryChat)
  const replacing = useChatStore((s) => s.replacing[conversationId ?? ''])

  // Anything that makes the model's open question moot, as writing something
  // else does, or is about to: a run going, a message or a redo on its way.
  const superseded =
    isRunning(live) || sendMessage.isPending || regenerate.isPending || editMessage.isPending || Boolean(outgoing) || Boolean(replacing)
  const working = superseded || answerQuestion.isPending || researchPlan.isPending

  const session = useSession().data
  const {
    features,
    available,
    modelById,
    modelId,
    pickModel,
    accepts,
    uploadHint,
    canAttach,
    effort,
    thinkingLevels,
    canThink,
    pickEffort,
    webSearch,
    canSearch,
    pickWebSearch,
    skillsOn,
    browser,
    canBrowse,
    pickBrowser,
  } = useChatComposerPrefs({
    conversationId,
    conversation: conversation.data,
    userId: session?.id,
  })

  const availableSkills = useAvailableSkills(conversationId, skillsOn)
  const attachments = useAttachments(accepts)
  // Other conversations the message is to refer to ("+" → 引用其他对话): not
  // files, so nothing goes up; the server reads them when the model is asked.
  const [references, setReferences] = useState<ConversationReference[]>([])
  // Pictures picked with 「拿来改」 (GeneratedImages) for this conversation's next message.
  const pictureRefs = usePictureRefs()
  const pickedPictures = useMemo(
    () => (conversationId && pictureRefs.conversationId === conversationId ? pictureRefs.pictures : []),
    [conversationId, pictureRefs.conversationId, pictureRefs.pictures],
  )
  // Skills picked with / for the message being written.
  const [pickedSkills, setPickedSkills] = useState<string[]>([])
  // Deep research picked in the "+" menu for it.
  const [pickedResearch, setPickedResearch] = useState(false)
  const refer = useCallback((reference: ConversationReference) => {
    setReferences((current) =>
      current.some((r) => r.conversationId === reference.conversationId) ? current : [...current, reference],
    )
  }, [])
  const unrefer = useCallback((id: string) => {
    setReferences((current) => current.filter((r) => r.conversationId !== id))
  }, [])
  const fileDrop = useFileDrop((files) => {
    if (canAttach) attachments.add(files)
    else toast.error(uploadHint, { id: 'file-upload-unavailable' })
  })

  // Pictures an answer gives by address come through the server, for this
  // conversation only; described ones are found by it (found-image.ts).
  const images = useMemo(
    () => (conversationId ? proxiedImages(API_BASE_URL, conversationId) : () => null),
    [conversationId],
  )

  const liveRun = live?.run ?? null
  const liveRunId = liveRun?.run.id
  const liveRunModel = liveRun?.run.model
  const liveRunStatus = liveRun?.run.status
  const liveRunContinues = liveRun?.run.continues
  const liveMessages = liveRun?.messages

  // Structural turns only rebuild when committed rows, run identity/status,
  // replacing, or summary change — NOT on 20Hz streaming deltas — so every
  // historical Turn keeps its object identity and memoized turns skip re-render.
  const structuralTurns = useMemo(() => {
    const placeholderLive: LiveRun | null =
      liveRunId && liveMessages && liveRunStatus
        ? {
            run: {
              id: liveRunId,
              model: liveRunModel ?? '',
              status: liveRunStatus,
              continues: liveRunContinues,
            } as LiveRun['run'],
            messages: liveMessages,
            partial: null,
            retry: null,
            tools: EMPTY_TOOLS,
            progress: EMPTY_PROGRESS,
            compacting: false,
            fresh: EMPTY_FRESH,
            freshFrom: 0,
            step: 0,
          }
        : null
    return buildTurns(messages.data?.items ?? [], placeholderLive, replacing, summary)
  }, [messages.data, liveRunId, liveRunModel, liveRunStatus, liveRunContinues, liveMessages, replacing, summary])

  const turns = useMemo(() => {
    if (!liveRun) return structuralTurns
    let changed = false
    const next = structuralTurns.map((turn) => {
      if (turn.kind === 'assistant' && turn.live !== null) {
        changed = true
        return { ...turn, partial: liveRun.partial, live: liveRun }
      }
      return turn
    })
    return changed ? next : structuralTurns
  }, [structuralTurns, liveRun])

  const markOf = useModelMarks(
    useMemo(() => structuralTurns.map((turn) => (turn.kind === 'assistant' ? turnModel(turn) : null)), [structuralTurns]),
  )
  // Where the person picked the conversation up again after a pause: a time
  // above their message, as the model is told it (lib/time-gap.ts).
  const gaps = useMemo(() => timeGaps(structuralTurns), [structuralTurns])
  // "Today" and "yesterday" are from when the page opened.
  const [openedAt] = useState(() => Date.now())

  const hasOlder = messages.hasNextPage
  const isEmpty = !outgoing && (!conversationId || (!messages.isPending && turns.length === 0))
  const transcriptShown = !isEmpty && !(conversationId && messages.isPending && !outgoing)

  // Grows as the reply streams, so the tail-follow reacts to tokens and not
  // only to new rows.
  const streamed = (live?.run?.partial ?? []).reduce(
    (n, part) => n + (part.type === 'tool_call' ? part.rawArguments.length : 'text' in part ? part.text.length : 0),
    0,
  )

  const {
    scrollRef,
    columnRef,
    dock,
    showJump,
    scrollToBottom,
    handleScroll,
    parkAtBottom,
    focusComposer,
    floor,
    start,
  } = useTranscriptScroll({
    structuralTurns,
    isEmpty,
    transcriptShown,
    hasOlder,
    isPending: messages.isPending,
    isFetchingNextPage: messages.isFetchingNextPage,
    isFetchNextPageError: messages.isFetchNextPageError,
    fetchNextPage: messages.fetchNextPage,
    streamed,
    outgoing,
    replacing,
  })

  const outline = useMemo(() => turnOutline(structuralTurns.slice(start)), [structuralTurns, start])

  // While the conversation ends on a message moderation refused, it does not go
  // on until that message is reworded: the composer is its editor (sending from it
  // is an edit of the refused message), and nothing else is offered below.
  const mode = useMemo(() => composerMode(structuralTurns), [structuralTurns])
  const revising = mode.kind === 'revise' ? mode.message : null
  // A writing block's passage waiting in this conversation's composer.
  const quoteState = useDocumentQuote()
  const quotes = useMemo(
    () => quoteState.quotes.filter((q) => q.conversationId === conversationId),
    [quoteState.quotes, conversationId],
  )
  const setQuote = quoteState.set

  // The last answer can be asked for again (not while a refused message ends the
  // conversation: it is reworded first).
  const last = useMemo(() => regenerable(structuralTurns), [structuralTurns])
  const lastAnswerKey = last?.answer.key ?? null

  // The deep research plan the last reply ended on, if nobody has decided on it
  // or written past it; and the one whose changes the composer is writing
  // (编辑), while it is still the one waiting.
  const planCallId = useMemo(() => pendingPlan(structuralTurns, superseded), [structuralTurns, superseded])
  const [revisingPlan, setRevisingPlan] = useState<{ callId: string; title: string } | null>(null)
  const editingPlan = revisingPlan && revisingPlan.callId === planCallId ? revisingPlan : null
  const decidePlanMutate = researchPlan.mutate
  const decidePlan = useCallback(
    (callId: string, decision: 'start' | 'revise' | 'cancel', feedback?: string, onFailed?: () => void) => {
      parkAtBottom()
      decidePlanMutate(
        { callId, decision, feedback, model: modelId || undefined, reasoningEffort: canThink ? effort : undefined },
        { onError: () => onFailed?.() },
      )
    },
    [canThink, decidePlanMutate, effort, modelId, parkAtBottom],
  )
  const editingPlanId = editingPlan?.callId ?? null
  const planBusy = researchPlan.isPending
  const planActions = useMemo<PlanActions>(
    () => ({
      callId: planCallId,
      busy: planBusy,
      editing: editingPlanId,
      onStart: (callId) => decidePlan(callId, 'start'),
      onCancel: (callId) => decidePlan(callId, 'cancel'),
      onEdit: (callId, title) => {
        setRevisingPlan({ callId, title })
        focusComposer()
      },
    }),
    [decidePlan, editingPlanId, focusComposer, planBusy, planCallId],
  )
  const allowance = features?.deepResearch
  const researchDesc = !allowance
    ? ''
    : allowance.unlimited
      ? t('chat.attach.research-desc')
      : allowance.left > 0
        ? `${t('chat.attach.research-desc')} · ${t('chat.attach.research-left', { count: allowance.left })}`
        : t('chat.attach.research-used', { date: new Date(allowance.resetsAt).toLocaleDateString(i18n.language, { month: 'long', day: 'numeric' }) })

  // The question the last reply ended on, if nobody has answered or written past it.
  const askingCallId = useMemo(() => pendingQuestion(structuralTurns, superseded), [structuralTurns, superseded])
  const asking = useMemo(() => askedQuestions(structuralTurns, askingCallId), [askingCallId, structuralTurns])
  // The panel put away for this question (Skip, ✕ or Escape); the line in the
  // reply brings it back.
  const [dismissedCallId, setDismissedCallId] = useState<string | null>(null)
  const reopenQuestion = useCallback(() => setDismissedCallId(null), [])
  const dismissQuestion = () => {
    if (asking) setDismissedCallId(asking.callId)
    focusComposer()
  }
  const handleAnswer = (callId: string, answers: AskAnswer[]) => {
    parkAtBottom()
    answerQuestion.mutate({
      callId,
      answers,
      model: modelId || undefined,
      reasoningEffort: canThink ? effort : undefined,
      webSearch: canSearch ? webSearch : undefined,
      browser: canBrowse ? browser : undefined,
    })
  }

  const regenerateMutate = regenerate.mutate
  const lastInputId = last?.inputId
  const handleRegenerate = useCallback(() => {
    if (!lastInputId) return
    parkAtBottom()
    regenerateMutate({
      inputId: lastInputId,
      model: modelId || undefined,
      reasoningEffort: canThink ? effort : undefined,
      webSearch: canSearch ? webSearch : undefined,
      browser: canBrowse ? browser : undefined,
    })
  }, [browser, canBrowse, canSearch, canThink, effort, lastInputId, modelId, parkAtBottom, regenerateMutate, webSearch])

  // Taking the compression back is not offered under a run: it would change
  // the context in the middle of the run's tool loop.
  const undoCompactionMutate = undoCompaction.mutate
  const undoCompactionPending = undoCompaction.isPending
  const canUndoCompaction = !working && !outgoing
  const divider = useMemo(
    () => ({
      onUndo: canUndoCompaction ? () => undoCompactionMutate() : undefined,
      undoing: undoCompactionPending,
    }),
    [canUndoCompaction, undoCompactionMutate, undoCompactionPending],
  )

  // Any question can be reworded and asked again: the old wording and the turns
  // after it are deleted, and the new wording goes on the end.
  const [refusedEdit, setRefusedEdit] = useState<{ id: string; content: string } | null>(null)
  const clearRefusedEdit = useCallback(() => setRefusedEdit(null), [])
  const editMessageMutate = editMessage.mutate
  const editQuestion = useCallback(
    (message: Message, content: string) => {
      parkAtBottom()
      setRefusedEdit(null)
      editMessageMutate(
        {
          messageId: message.id,
          content,
          attachments: message.attachments ?? [],
          references: message.references,
          model: modelId || undefined,
          reasoningEffort: canThink ? effort : undefined,
          webSearch: canSearch ? webSearch : undefined,
          browser: canBrowse ? browser : undefined,
        },
        // Refused (content moderation, a limit): the question is back as it was,
        // and the field reopens with the words that were typed.
        { onError: () => setRefusedEdit({ id: message.id, content }) },
      )
    },
    [browser, canBrowse, canSearch, canThink, editMessageMutate, effort, modelId, parkAtBottom, webSearch],
  )

  // The refused message the composer was filled with, so that a person who
  // empties the box is not given its words back. Empty on arrival (a refresh,
  // another device), the box takes them; refused from this box, they are there.
  const filledFor = useRef<string | null>(null)
  const reviseId = revising?.id ?? null
  const fillRevision = useEffectEvent(() => {
    const next = reviseDraft(mode, input, filledFor.current)
    filledFor.current = next.handled
    if (next.fill !== null) setInput(next.fill)
  })
  useEffect(() => {
    fillRevision()
  }, [reviseId])

  // Whether this page is still on screen. A send that was under way when the
  // reader opened another conversation finishes in the background, and must not
  // touch the page that has replaced this one.
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  // Whether the model is at its spending cap, said to the reader if so. The
  // list may be a minute old, or kept from an earlier visit, so it is asked
  // again before refusing - the cap may have been raised since.
  const capacityRefused = useCallback(async () => {
    if (!modelById.get(modelId)?.atCapacity) return false
    const fresh = await queryClient.fetchQuery({ ...chatModelsQueryOptions, staleTime: 0 }).catch(() => undefined)
    // Could not be asked: let the server decide, as it always does.
    if (!fresh?.find((m) => m.id === modelId)?.atCapacity) return false
    toast.error(t('chat.send-error.model_capacity_reached'), { id: 'model-capacity' })
    return true
  }, [modelById, modelId, queryClient, t])

  const handleSend = useCallback(async () => {
    const typed = input.trim()
    if (!typed || attachments.uploading || attachments.failed) return
    // What to change in the plan being revised (编辑): its answer, not a message.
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
    const quoted = quotes.length > 0 && !revising ? quotes : null
    const picked = revising ? [] : pickedSkills
    const research = !revising && pickedResearch && Boolean(allowance)
    const unpicked = quoted ? quoteMessage(quoted, typed) : typed
    const pictured = revising ? [] : pickedPictures
    const content = skillMessage(picked, imageRefMessage(pictured.map((p) => p.handle), unpicked), research)
    // Read from the store, not from this render, so a second Enter in the same moment finds the first.
    const now = useChatStore.getState()
    if (
      working ||
      createConversation.isPending ||
      now.outbox[conversationId ?? ''] ||
      (conversationId && isRunning(now.live[conversationId]))
    ) {
      return
    }
    if (await capacityRefused()) return
    const attachmentIds = attachments.ids
    const referred = references
    const conversationIds = referred.map((r) => r.conversationId)
    const referBack = () => {
      setReferences((current) => (current.length > 0 ? current : referred))
      setPickedSkills((current) => (current.length > 0 ? current : picked))
      if (research) setPickedResearch(true)
      if (conversationId) for (const picture of pictured) usePictureRefs.getState().add(conversationId, picture)
    }
    setInput('')
    setReferences([])
    setPickedSkills([])
    setPickedResearch(false)
    if (pictured.length > 0) usePictureRefs.getState().clear()
    const taken = attachments.take()
    if (quoted) setQuote(null)
    const item = {
      content,
      attachments: attachments.items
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
    parkAtBottom()

    if (conversationId && revising) {
      parkAtBottom()
      editMessage.mutate(
        {
          messageId: revising.id,
          content,
          attachments: item.attachments,
          references: referred,
          attachmentIds,
          conversationIds,
          model: modelId || undefined,
          reasoningEffort: canThink ? effort : undefined,
          webSearch: canSearch ? webSearch : undefined,
          browser: canBrowse ? browser : undefined,
        },
        {
          onSuccess: () => attachments.release(taken),
          onError: () => {
            setInput((current) => current || unpicked)
            attachments.restore(taken)
            referBack()
          },
        },
      )
      return
    }

    if (conversationId) {
      post(conversationId, item)
      sendMessage.mutate(
        {
          content,
          model: modelId || undefined,
          reasoningEffort: canThink ? effort : undefined,
          webSearch: canSearch ? webSearch : undefined,
          browser: canBrowse ? browser : undefined,
          attachmentIds,
          conversationIds,
        },
        {
          onSuccess: () => attachments.release(taken),
          onError: () => {
            unpost(conversationId)
            setInput((current) => current || unpicked)
            attachments.restore(taken)
            referBack()
          },
        },
      )
      return
    }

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
      setInput((current) => current || unpicked)
      attachments.restore(taken)
      referBack()
      toast.error(t('chat.send-error.generic'))
      return
    }
    const madeId = created.id
    setTemporaryChat(false)
    post(madeId, item)
    if (alive.current) onCreated(madeId)
    else unpost('', item)

    try {
      await sendMessage.mutateAsync({
        conversationId: madeId,
        content,
        model: modelId || undefined,
        reasoningEffort: canThink ? effort : undefined,
        webSearch: canSearch ? webSearch : undefined,
        browser: canBrowse ? browser : undefined,
        attachmentIds,
        conversationIds,
      })
    } catch (error) {
      const wroteNothing = startWroteNothing(error)
      if (wroteNothing) deleteConversation.mutate(madeId)
      if (!alive.current) return
      const usable = returnableFiles(error, taken)
      attachments.release(taken.filter((file) => !usable.includes(file)))
      attachments.restore(usable)
      referBack()
      setInput((current) => current || unpicked)
      if (wroteNothing) onRemoved(madeId)
      else await navigate({ to: '/chat/$conversationId', params: { conversationId: madeId }, replace: true })
      return
    }
    attachments.release(taken)
    if (!alive.current) return
    await navigate({ to: '/chat/$conversationId', params: { conversationId: madeId }, replace: true })
  }, [
    attachments,
    canSearch,
    canThink,
    capacityRefused,
    conversationId,
    createConversation,
    deleteConversation,
    editMessage,
    effort,
    input,
    modelId,
    navigate,
    onCreated,
    onRemoved,
    parkAtBottom,
    pickedPictures,
    pickedSkills,
    pickedResearch,
    allowance,
    editingPlan,
    decidePlan,
    post,
    quotes,
    references,
    revising,
    sendMessage,
    setQuote,
    working,
    setTemporaryChat,
    t,
    temporaryChat,
    unpost,
    webSearch,
    browser,
    canBrowse,
  ])

  // A choice picked in the last answer (genui/choices.tsx): sent as the
  // reader's next message, the way the composer sends one, leaving whatever is
  // in the composer where it is. Not while a refused message is being reworded.
  const handlePick = useCallback(
    async (content: string) => {
      if (!conversationId || revising) return
      const now = useChatStore.getState()
      if (working || now.outbox[conversationId] || isRunning(now.live[conversationId])) return
      if (await capacityRefused()) return
      const item = { content, attachments: [] }
      parkAtBottom()
      post(conversationId, item)
      sendMessage.mutate(
        {
          content,
          model: modelId || undefined,
          reasoningEffort: canThink ? effort : undefined,
          webSearch: canSearch ? webSearch : undefined,
          browser: canBrowse ? browser : undefined,
        },
        {
          onError: () => {
            unpost(conversationId, item)
            setInput((current) => current || content)
          },
        },
      )
    },
    [browser, canBrowse, canSearch, canThink, capacityRefused, conversationId, effort, modelId, parkAtBottom, post, revising, sendMessage, unpost, webSearch, working],
  )

  // What was sent after each reply, for its Choices blocks to mark the choice
  // it was (genui/choices.tsx). Only the last answer's can send (below).
  const outgoingContent = outgoing?.content
  const sentAfter = useMemo(() => sentAfterReplies(structuralTurns, outgoingContent), [outgoingContent, structuralTurns])
  const canPick = !working && !outgoing && !revising
  const pickChoice = useCallback((message: string) => void handlePick(message), [handlePick])
  const lastChoices = useMemo<ChoicesActions>(() => {
    if (!lastAnswerKey) return NO_CHOICES
    const base = sentAfter.get(lastAnswerKey)
    if (!canPick) return base ?? NO_CHOICES
    return { next: base?.next, pick: pickChoice }
  }, [canPick, lastAnswerKey, pickChoice, sentAfter])

  const handleStop = useCallback(() => {
    const runId = live?.run?.run.id
    if (runId) cancelRun.mutate(runId)
  }, [cancelRun, live])

  // The message of a first send was shown under the empty key until the page
  // took the conversation as its own; now it is under the conversation's.
  useEffect(() => {
    if (conversationId) unpost('')
  }, [conversationId, unpost])

  // A temporary chat, made or about to be: the chat is drawn in its dark frame.
  const temporaryMode = conversationId ? Boolean(conversation.data?.temporary) : temporaryChat
  const exitTemporary = () => {
    setTemporaryChat(false)
    if (conversationId) void navigate({ to: '/' })
  }

  const title = conversationId ? displayTitle(conversation.data?.title, t) : t('chat.nav.new')

  const panels = useChatSidePanels({
    conversationId,
    temporaryMode,
    isAdmin: session?.role === 'admin',
    requestTraces: features?.requestTraces === true,
    subagentsEnabled: features?.subagents === true,
  })

  // Exactly one composer for every state; on the empty state it docks beneath
  // the centred welcome rather than living inside it.
  const composer = (
    <Composer
      value={input}
      onValueChange={setInput}
      speechInput={features?.speechInput}
      onSend={() => void handleSend()}
      onStop={handleStop}
      note={revising ? t('chat.revise.label') : undefined}
      pictures={
        pickedPictures.length > 0 && !revising
          ? {
              items: pickedPictures.map((p) => ({ id: p.id, handle: p.handle, src: pictureSrc(API_BASE_URL, p.id) })),
              onRemove: pictureRefs.remove,
            }
          : undefined
      }
      research={
        allowance && !revising && !editingPlan
          ? {
              picked: pickedResearch,
              desc: researchDesc,
              blocked: !allowance.unlimited && allowance.left === 0,
              onPick: () => setPickedResearch(true),
              onUnpick: () => setPickedResearch(false),
            }
          : undefined
      }
      browser={
        canBrowse && !revising && !editingPlan
          ? { open: browser, onOpen: () => pickBrowser(true), onClose: () => pickBrowser(false) }
          : undefined
      }
      plan={editingPlan ? { title: editingPlan.title, onStop: () => setRevisingPlan(null) } : undefined}
      skills={
        skillsOn && !revising && !editingPlan
          ? {
              picked: pickedSkills,
              available: availableSkills.data ?? [],
              onPick: (name) => setPickedSkills((current) => (current.includes(name) ? current : [...current, name])),
              onUnpick: (name) => setPickedSkills((current) => current.filter((n) => n !== name)),
            }
          : undefined
      }
      quotes={
        revising
          ? undefined
          : quotes.map((q, i) => ({ title: q.title, passage: q.passage, fromAnswer: !q.documentId, onRemove: () => quoteState.remove(i) }))
      }
      working={working}
      disabled={createConversation.isPending}
      modelSlot={
        <>
          {conversationId && (
            <ContextMeter conversationId={conversationId} limit={modelById.get(modelId)?.contextLimit} />
          )}
          {canThink && <ThinkingPicker levels={thinkingLevels} value={effort} onChange={pickEffort} />}
          <ModelPicker models={available} value={modelId} onChange={pickModel} />
        </>
      }
      toolsSlot={canSearch && <WebSearchToggle on={webSearch} onChange={pickWebSearch} />}
      attach={{
        accept: acceptAttribute(accepts),
        hint: uploadHint,
        items: attachments.items,
        onAdd: attachments.add,
        onRemove: attachments.remove,
        conversationId,
        references,
        onRefer: refer,
        onUnrefer: unrefer,
        blocked: attachments.uploading
          ? t('chat.file.wait')
          : attachments.failed
            ? t('chat.file.failed')
            : undefined,
      }}
    />
  )

  return (
    <main
      className={cn(
        'n-main',
        isEmpty && 'is-welcome',
        temporaryMode && 'is-temporary',
        panels.beside && 'has-doc',
        panels.docFull && 'is-doc-full',
      )}
      style={panels.panelWidth ? ({ '--n-doc-user-w': `${panels.panelWidth}px` } as React.CSSProperties) : undefined}
      {...fileDrop.handlers}
    >
      <DropOverlay show={fileDrop.dragging} unavailable={canAttach ? undefined : uploadHint} />
      <div className={conversationId ? 'n-topbar has-chat' : 'n-topbar'}>
        <SidebarToggle />
        {/* A temporary chat is never titled; its band says what it is. */}
        {conversationId && !temporaryMode && <div className="n-chat-title">{title}</div>}
        {panels.traceable && (
          <div className="n-view-switch" role="tablist" aria-label={t('trace.switch')}>
            <button type="button" role="tab" aria-selected={!panels.tracing} className={cn('n-view-tab', !panels.tracing && 'active')} onClick={() => panels.setTraceOpen(false)}>
              {t('trace.conversation')}
            </button>
            <button type="button" role="tab" aria-selected={panels.tracing} className={cn('n-view-tab', panels.tracing && 'active')} onClick={() => panels.setTraceOpen(true)}>
              {t('trace.title')}
            </button>
          </div>
        )}
        <div className="n-topbar-end">
          {!temporaryMode && !conversationId && <TemporaryToggle />}
          {panels.subagentsOn && conversationId && !panels.tracing && <SubagentsButton conversationId={conversationId} />}
          {conversationId && !panels.tracing && <DocumentsMenu conversationId={conversationId} />}
        </div>
      </div>

      <ChatSidePanels conversationId={conversationId} running={isRunning(live)} panels={panels} />

      {conversationId && !revising && (
        <AskSelection
          scope={columnRef}
          onAsk={(passage) => {
            quoteState.add({ ...answerQuote(passage), conversationId })
            focusComposer()
          }}
        />
      )}

      <div className={isEmpty ? 'n-scroll n-scroll-welcome' : 'n-scroll'} ref={scrollRef} onScroll={handleScroll}>
        {conversationId && messages.isPending && !outgoing ? (
          <div className="n-loading" role="status" aria-label={t('state.loading')}>
            <span className="n-spinner" data-motion="essential" />
          </div>
        ) : isEmpty ? (
          <Welcome />
        ) : (
          <ImageSource.Provider value={images}>
            <LinkPreviews.Provider value={conversationId ?? null}>
              <div className={attachments.items.length > 0 ? 'n-column n-chat-fade has-files' : 'n-column n-chat-fade'} ref={columnRef}>
                {(start > floor || hasOlder) && (
                  // Room for the spinner is always kept while there is more above,
                  // so it appearing does not move the transcript.
                  <div className="flex h-10 items-center justify-center" data-edge>
                    {messages.isFetchingNextPage && (
                      <span className="n-spinner" data-motion="essential" role="status" aria-label={t('state.loading')} />
                    )}
                  </div>
                )}
                {turns.slice(start).map((turn) => (
                  <Fragment key={turn.key}>
                    {turn.kind === 'user' ? (
                      <UserMessage
                        message={turn.message}
                        anchor={turn.key}
                        time={
                          gaps.has(turn.key)
                            ? gapLabel(gaps.get(turn.key)!, Math.max(openedAt, gaps.get(turn.key)!), i18n.resolvedLanguage ?? 'zh', {
                                today: t('chat.time-gap.today'),
                                yesterday: t('chat.time-gap.yesterday'),
                              })
                            : undefined
                        }
                        // The refused message that ends the conversation is edited in the composer.
                        onEdit={!working && !outgoing && turn.message.id !== revising?.id ? editQuestion : undefined}
                        restoredDraft={refusedEdit?.id === turn.message.id ? refusedEdit.content : undefined}
                        onDraftDone={clearRefusedEdit}
                      />
                    ) : turn.kind === 'reports' ? (
                      // Sub-agents' reports, delivered while the conversation was idle:
                      // a divider each, and the reply they started below.
                      <div className="n-msg-notice">
                        <SubagentReportLines conversationId={turn.message.conversationId} notices={turn.notices} divider />
                      </div>
                    ) : turn.kind === 'refusal' ? (
                      // The reply to a message moderation refused, where the model's would be.
                      <RefusedReply modelId={modelId} model={modelById.get(modelId)} refusal={refusals[turn.message.id] ?? {}} />
                    ) : (
                      <ChoicesContext
                        value={turn.key === lastAnswerKey ? lastChoices : (sentAfter.get(turn.key) ?? NO_CHOICES)}
                      >
                        <AssistantTurn
                          turn={turn}
                          modelId={turnModel(turn) ?? modelId}
                          model={markOf(turnModel(turn) ?? modelId)}
                          askingCallId={askingCallId}
                          onOpenQuestion={reopenQuestion}
                          plan={planActions}
                          onRegenerate={turn.key === lastAnswerKey && !working && !outgoing ? handleRegenerate : undefined}
                          divider={divider}
                        />
                      </ChoicesContext>
                    )}
                    {/* Where the compressed context ends. The messages above are all still here. */}
                    {turn.after && <CompactionDivider summary={turn.after} {...divider} />}
                  </Fragment>
                ))}
                {replacing && !outgoing && <PendingReply modelId={modelId} model={modelById.get(modelId)} />}
                {outgoing && (
                  <>
                    <UserMessage
                      message={{
                        id: 'outbox',
                        conversationId: conversationId ?? '',
                        role: 'user',
                        content: outgoing.content,
                        parts: [],
                        status: 'complete',
                        createdAt: '',
                        attachments: outgoing.attachments,
                        references: outgoing.references,
                      }}
                    />
                    <PendingReply modelId={modelId} model={modelById.get(modelId)} />
                  </>
                )}
              </div>
            </LinkPreviews.Provider>
          </ImageSource.Provider>
        )}
      </div>

      {conversationId && !isEmpty && !panels.tracing && !panels.beside && <TurnNavigator entries={outline} scrollRef={scrollRef} />}

      <div ref={dock} className="n-composer-dock">
        <div className="n-column relative">
          {asking && (
            <AskUserDock
              key={asking.callId}
              questions={asking.questions}
              busy={answerQuestion.isPending}
              hidden={dismissedCallId === asking.callId}
              onSubmit={(answers) => handleAnswer(asking.callId, answers)}
              onDismiss={dismissQuestion}
            />
          )}
          {showJump && !isEmpty && (
            <button
              type="button"
              className="n-scroll-bottom"
              aria-label={t('chat.scroll-bottom')}
              onClick={() => scrollToBottom()}
            >
              <ArrowDown className="h-4 w-4" />
            </button>
          )}
          {panels.subagentsOn && conversationId && <SubagentSummary conversationId={conversationId} />}
          {composer}
          {isEmpty && !temporaryMode && <WelcomeStarters onPick={setInput} />}
        </div>
      </div>
      {/* Last, so turning it on or off never shifts the elements above it. */}
      {temporaryMode && <TemporaryBar onExit={exitTemporary} />}
    </main>
  )
}

/** The model a reply was answered with: its run's, or its rows'. */
function turnModel(turn: Extract<ReturnType<typeof buildTurns>[number], { kind: 'assistant' }>) {
  return turn.live?.run.model ?? turn.responses.find((m) => m.model)?.model
}

export default ChatView
