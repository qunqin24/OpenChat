import { Search, X } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, View } from 'react-native'

import { TextInput } from '@/components/TextInput'
import { useColors } from '@/theme'

/** A page's search: a filled pill with what is typed and a way to clear it. */
export function SearchField({ value, onChange, placeholder, maxLength }: { value: string; onChange: (value: string) => void; placeholder: string; maxLength?: number }) {
  const { t } = useTranslation()
  const colors = useColors()
  return (
    <View style={[styles.search, { backgroundColor: colors.field }]}>
      <Search size={16} color={colors.text3} />
      <TextInput
        style={[styles.input, { color: colors.text }]}
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        placeholderTextColor={colors.text3}
        accessibilityLabel={placeholder}
        returnKeyType="search"
        onChangeText={onChange}
      />
      {value ? (
        <Pressable hitSlop={14} onPress={() => onChange('')} accessibilityRole="button" accessibilityLabel={t('chat.search.clear')}>
          <X size={16} color={colors.text3} />
        </Pressable>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 46, borderRadius: 23, paddingHorizontal: 16 },
  input: { flex: 1, height: 46, fontSize: 15, paddingVertical: 0 },
})
