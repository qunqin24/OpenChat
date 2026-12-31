import type { ChatModel } from '@openchat/api-client'
import * as Haptics from 'expo-haptics'
import { Check } from 'lucide-react-native'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, Text, View } from 'react-native'

import { Button } from '@/components/Button'
import { ModelIcon, preloadModelIcons } from '@/components/ModelIcon'
import { Sheet } from '@/components/Sheet'
import { useColors } from '@/theme'

/**
 * The model the next run answers with, picked in a sheet from the foot of the
 * screen, as ChatGPT's app has it: a mark and a name a row, the chosen one
 * ticked. A tap chooses and the sheet stays, so the tick is seen to move; Done
 * goes back to the message. A model at capacity stays in the list, dimmed and
 * marked full (`atCapacity`).
 */
export function ModelSheet({ open, onClose, models, modelId, onPick }: { open: boolean; onClose: () => void; models: ChatModel[]; modelId: string; onPick: (id: string) => void }) {
  const { t } = useTranslation()
  const colors = useColors()
  useEffect(() => preloadModelIcons(models), [models])
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t('chat.model.pick')}
      foot={
        <View style={styles.foot}>
          <Button label={t('mobile.done')} onPress={onClose} />
        </View>
      }
    >
      <View accessibilityRole="radiogroup">
        {models.length === 0 ? <Text style={[styles.empty, { color: colors.text3 }]}>{t('chat.model.none')}</Text> : null}
        {models.map((m) => {
          const checked = m.id === modelId
          return (
            <Pressable
              key={m.id}
              disabled={m.atCapacity}
              onPress={() => {
                if (checked) return
                void Haptics.selectionAsync()
                onPick(m.id)
              }}
              accessibilityRole="radio"
              accessibilityState={{ checked, disabled: m.atCapacity }}
              accessibilityHint={m.atCapacity ? t('chat.model.at-capacity') : undefined}
              style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.press }, m.atCapacity && styles.full]}
            >
              <ModelIcon providerId={m.providerId} family={m.family} name={m.name} size={22} />
              <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>
                {m.name}
              </Text>
              {m.atCapacity ? <Text style={[styles.tag, { color: colors.text2 }]}>{t('chat.model.full')}</Text> : checked ? <Check size={18} color={colors.text} /> : null}
            </Pressable>
          )
        })}
      </View>
    </Sheet>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 13, height: 54, paddingHorizontal: 12, borderRadius: 18 },
  name: { flex: 1, fontSize: 16, fontWeight: '500' },
  full: { opacity: 0.4 },
  tag: { fontSize: 13 },
  empty: { fontSize: 14, padding: 14, textAlign: 'center' },
  foot: { paddingTop: 12 },
})
