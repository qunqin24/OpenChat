import { router } from 'expo-router'
import { useDrawerProgress } from '@react-navigation/drawer'
import { Drawer } from 'expo-router/drawer'
import type { ReactNode } from 'react'
import { StyleSheet } from 'react-native'
import Animated, { interpolate, useAnimatedStyle } from 'react-native-reanimated'

import { ConversationDrawer } from '@/components/chat/ConversationDrawer'
import { useShownConversation } from '@/lib/shown'
import { useColors } from '@/theme'

/**
 * The one chat screen, with the conversation list in a drawer from the left.
 * Opening a conversation or a new chat only changes the screen's address; the
 * screen decides what that means (chat-core/chat-view.ts). Settings, tasks, the
 * library and plugins are pages over all of it (the layout above): the drawer stays open under
 * them, to be there on the way back.
 */
export default function ChatLayout() {
  const colors = useColors()
  const shown = useShownConversation((s) => s.id)
  return (
    <Drawer
      screenOptions={{
        headerShown: false,
        // The chat is pushed aside, not covered, so its edge stays in view.
        drawerType: 'slide',
        swipeEdgeWidth: 48,
        drawerStyle: { width: '82%', backgroundColor: colors.drawer },
        overlayColor: 'transparent',
        sceneStyle: { backgroundColor: colors.drawer },
      }}
      screenLayout={({ children }) => <SceneCard>{children}</SceneCard>}
      drawerContent={({ navigation }) => (
        <ConversationDrawer
          current={shown}
          onOpen={(id) => {
            router.navigate({ pathname: '/', params: { id } })
            navigation.closeDrawer()
          }}
          onNewChat={() => {
            router.navigate({ pathname: '/', params: { n: String(Date.now()) } })
            navigation.closeDrawer()
          }}
          onLibrary={() => router.navigate('/library')}
          onPlugins={() => router.navigate('/plugins')}
          onTasks={() => router.navigate('/tasks')}
          onSettings={() => router.navigate('/settings')}
        />
      )}
    >
      <Drawer.Screen name="index" />
    </Drawer>
  )
}

/**
 * The screen beside the open drawer, as a card a level above it: its corners
 * round and it casts its shadow onto the drawer's darker ground, so it reads
 * as set aside rather than cut off at the drawer's edge.
 */
function SceneCard({ children }: { children: ReactNode }) {
  const colors = useColors()
  const progress = useDrawerProgress()
  const card = useAnimatedStyle(() => ({ borderRadius: interpolate(progress.value, [0, 1], [0, 32]) }))
  return <Animated.View style={[styles.card, { backgroundColor: colors.bg, boxShadow: colors.lifted }, card]}>{children}</Animated.View>
}

const styles = StyleSheet.create({
  card: { flex: 1, overflow: 'hidden' },
})
