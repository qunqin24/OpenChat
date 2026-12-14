import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { Conversation, ReasoningEffort } from '@openchat/api-client'
import { acceptsOf } from '@openchat/chat-core/attachments'
import { defaultModelId } from '@openchat/chat-core/model-capacity'
import { useChatFeatures, useChatModels, useUpdateConversationSettings } from '@/hooks/use-chat-models'
import { loadComposerPrefs, saveComposerPrefs } from '@/lib/composer-prefs'

/**
 * Resolves and persists the chat composer's per-conversation settings (model,
 * reasoning effort, web search, browser toggle) along with derived attachment
 * capabilities for the active model.
 */
export function useChatComposerPrefs({
  conversationId,
  conversation,
  userId,
}: {
  conversationId?: string
  conversation?: Conversation
  userId?: string
}) {
  const { t } = useTranslation()
  const models = useChatModels()
  const features = useChatFeatures()
  const updateSettings = useUpdateConversationSettings()

  const saved = useMemo(() => loadComposerPrefs(userId), [userId])

  // The model: what this conversation remembers, else what was picked on the
  // empty screen, else the last one picked, else the first one offered — each
  // only while it is still offered, since a model an administrator has taken
  // away (or kept for administrators) would only be refused. Until the list
  // arrives the conversation's own is trusted, so the picker does not flicker.
  //
  // A model at its spending cap is still offered (the picker shows it
  // disabled), so a conversation's own or a deliberate pick keeps it: swapping
  // the model under someone would answer a question with something they did not
  // choose. Only the last two, which nobody chose for this chat, steer around a
  // cap (defaultModelId), and sending on a capped model says why it cannot.
  const available = useMemo(() => models.data ?? [], [models.data])
  const [draftModel, setDraftModel] = useState<string>()
  const modelById = useMemo(() => new Map(available.map((m) => [m.id, m])), [available])
  const offered = (id: string | null | undefined) =>
    id && (models.data === undefined || modelById.has(id)) ? id : undefined
  const modelId =
    offered(conversation?.model) ?? offered(draftModel) ?? defaultModelId(available, saved.model)

  // Files: only what the selected model takes. Text files go to any model as words.
  const accepts = useMemo(() => acceptsOf(modelById.get(modelId)), [modelById, modelId])
  const anyModelTakesFiles = available.some((m) => acceptsOf(m).image || acceptsOf(m).pdf)
  const uploadHint = accepts.text
    ? accepts.image
      ? accepts.pdf
        ? t('chat.file.upload-all')
        : t('chat.file.upload-image-text')
      : accepts.pdf
        ? t('chat.file.upload-pdf-text')
        : t('chat.file.upload-text')
    : accepts.image
      ? accepts.pdf
        ? t('chat.file.upload-both')
        : t('chat.file.upload-image')
      : accepts.pdf
        ? t('chat.file.upload-pdf')
        : anyModelTakesFiles
          ? t('chat.file.unsupported')
          : t('chat.file.none')
  const canAttach = accepts.image || accepts.pdf || accepts.text

  const pickModel = useCallback(
    (id: string) => {
      setDraftModel(id)
      saveComposerPrefs(userId, { model: id })
      if (conversationId) updateSettings.mutate({ conversationId, model: id })
    },
    [conversationId, updateSettings, userId],
  )

  // Reasoning effort, remembered the same way. Offered only for a model the
  // catalogue says reasons; the server drops it for one it knows does not.
  const [draftEffort, setDraftEffort] = useState<ReasoningEffort>()
  const effort = conversation?.reasoningEffort ?? draftEffort ?? saved.effort ?? 'auto'
  const thinkingLevels = useMemo(() => modelById.get(modelId)?.reasoningEfforts ?? [], [modelById, modelId])
  const canThink = thinkingLevels.length > 0
  const pickEffort = useCallback(
    (next: ReasoningEffort) => {
      setDraftEffort(next)
      saveComposerPrefs(userId, { effort: next })
      if (conversationId) updateSettings.mutate({ conversationId, reasoningEffort: next })
    },
    [conversationId, updateSettings, userId],
  )

  // Web access, remembered the same way. Offered when the server has web
  // search on and the model may call tools; off, the run gets no web tools.
  const [draftWebSearch, setDraftWebSearch] = useState<boolean>()
  const webSearch = conversation?.webSearch ?? draftWebSearch ?? saved.webSearch ?? true
  const skillsOn = features.data?.skills === true
  const canSearch = (features.data?.webSearch ?? false) && (modelById.get(modelId)?.toolCall ?? true)
  const pickWebSearch = useCallback(
    (next: boolean) => {
      setDraftWebSearch(next)
      saveComposerPrefs(userId, { webSearch: next })
      if (conversationId) updateSettings.mutate({ conversationId, webSearch: next })
    },
    [conversationId, updateSettings, userId],
  )

  // The browser ("+" -> 浏览器), for whoever it is offered to, with a model that
  // calls tools: kept by the conversation, as a draft until its first message.
  // A new chat starts with it closed.
  const canBrowse = (features.data?.browser ?? false) && (modelById.get(modelId)?.toolCall ?? true)
  const [draftBrowser, setDraftBrowser] = useState(false)
  const [draftFor, setDraftFor] = useState(conversationId)
  if (draftFor !== conversationId) {
    setDraftFor(conversationId)
    setDraftBrowser(false)
  }
  const browser = conversationId ? (conversation?.browser ?? false) : draftBrowser
  const pickBrowser = useCallback(
    (next: boolean) => {
      if (conversationId) updateSettings.mutate({ conversationId, browser: next })
      else setDraftBrowser(next)
    },
    [conversationId, updateSettings],
  )

  return {
    features: features.data,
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
  }
}
