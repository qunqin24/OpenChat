import { Pressable, ScrollView, StyleSheet, Text } from 'react-native'

import { useColors } from '@/theme'

/** A page's filters in one line that scrolls sideways, the chosen one filled dark. */
export function Chips<T extends string>({ items, value, onChange, label }: { items: { key: T; label: string }[]; value: T; onChange: (key: T) => void; label: string }) {
  const colors = useColors()
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      accessibilityRole="tablist"
      accessibilityLabel={label}
      contentContainerStyle={styles.row}
    >
      {items.map((item) => {
        const on = item.key === value
        return (
          <Pressable
            key={item.key}
            onPress={() => onChange(item.key)}
            hitSlop={{ top: 4, bottom: 4 }}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            style={[styles.chip, { backgroundColor: on ? colors.accent : colors.field }]}
          >
            <Text style={[styles.text, { color: on ? colors.accentFg : colors.text }]} numberOfLines={1}>
              {item.label}
            </Text>
          </Pressable>
        )
      })}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  row: { gap: 8 },
  chip: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 999 },
  text: { fontSize: 14, fontWeight: '500' },
})
