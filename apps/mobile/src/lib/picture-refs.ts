import { create } from 'zustand'

import type { GeneratedPicture } from '@openchat/chat-core/image-tool'

/** At most this many pictures go with one message, as one image call may edit. */
export const MAX_PICTURE_REFS = 4

const NONE: GeneratedPicture[] = []

interface PictureRefState {
  byConversation: Record<string, GeneratedPicture[]>
  /** Picking one already picked changes nothing; past the cap the oldest goes. */
  add: (conversationId: string, picture: GeneratedPicture) => void
  remove: (conversationId: string, handle: string) => void
  /** Out of the composer and into the message being sent. */
  take: (conversationId: string) => GeneratedPicture[]
  /** Back again, the send having failed; ahead of any picked meanwhile. */
  restore: (conversationId: string, pictures: GeneratedPicture[]) => void
  clear: () => void
}

/** `pictures` once each, in order, the newest kept. */
const capped = (pictures: GeneratedPicture[]) =>
  pictures.filter((p, i) => pictures.findIndex((q) => q.handle === p.handle) === i).slice(-MAX_PICTURE_REFS)

/**
 * Pictures picked with 「拿来改」 for a conversation's next message (the web's
 * picture-ref-store): sent as `<image-ref id="img_…"/>` lines at its top
 * (chat-core/image-ref.ts).
 */
export const usePictureRefs = create<PictureRefState>()((set, get) => ({
  byConversation: {},
  add: (conversationId, picture) =>
    set(({ byConversation }) => ({
      byConversation: { ...byConversation, [conversationId]: capped([...(byConversation[conversationId] ?? NONE), picture]) },
    })),
  remove: (conversationId, handle) =>
    set(({ byConversation }) => ({
      byConversation: { ...byConversation, [conversationId]: (byConversation[conversationId] ?? NONE).filter((p) => p.handle !== handle) },
    })),
  take: (conversationId) => {
    const taken = get().byConversation[conversationId] ?? NONE
    if (taken.length > 0) set(({ byConversation }) => ({ byConversation: { ...byConversation, [conversationId]: NONE } }))
    return taken
  },
  restore: (conversationId, pictures) =>
    set(({ byConversation }) => ({
      byConversation: { ...byConversation, [conversationId]: capped([...pictures, ...(byConversation[conversationId] ?? NONE)]) },
    })),
  clear: () => set({ byConversation: {} }),
}))

/** A conversation's picked pictures; the same empty list every time, for a selector. */
export const pictureRefsOf = (state: Pick<PictureRefState, 'byConversation'>, conversationId: string | undefined) =>
  (conversationId && state.byConversation[conversationId]) || NONE
