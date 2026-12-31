import { Stack } from 'expo-router'

import { ShareInbox } from '@/components/ShareInbox'
import { useColors } from '@/theme'

/** Opened at a page's own address, the chat is still under it to go back to. */
export const unstable_settings = { anchor: '(chat)' }

/**
 * The signed-in app: the chat with its drawer, and over it the pages opened
 * from that drawer. A page slides in from the right over the drawer as it
 * stands, and going back slides it off again, onto the same drawer.
 */
export default function AppLayout() {
  const colors = useColors()
  return (
    <>
      <ShareInbox />
      <Stack screenOptions={{ headerShown: false, animation: 'ios_from_right', contentStyle: { backgroundColor: colors.bg } }} />
    </>
  )
}
