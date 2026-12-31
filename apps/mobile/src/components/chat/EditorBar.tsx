import {
  Bold,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  Link2,
  List,
  ListOrdered,
  Redo2,
  TextQuote,
  Undo2,
  type LucideIcon,
} from 'lucide-react-native'
import type { ParseKeys } from 'i18next'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, View } from 'react-native'

import { Press } from '@/components/Press'
import { toggleBlock, toggleInline, toggleLink, type Edit } from '@/lib/markdown-edit'
import { useColors } from '@/theme'

const FORMATS: { label: ParseKeys; icon: LucideIcon; change: (edit: Edit) => Edit }[] = [
  { label: 'document.bold', icon: Bold, change: (edit) => toggleInline(edit, '**') },
  { label: 'document.italic', icon: Italic, change: (edit) => toggleInline(edit, '*') },
  { label: 'document.block.h1', icon: Heading1, change: (edit) => toggleBlock(edit, 'h1') },
  { label: 'document.block.h2', icon: Heading2, change: (edit) => toggleBlock(edit, 'h2') },
  { label: 'document.block.h3', icon: Heading3, change: (edit) => toggleBlock(edit, 'h3') },
  { label: 'document.block.bullet', icon: List, change: (edit) => toggleBlock(edit, 'bullet') },
  { label: 'document.block.ordered', icon: ListOrdered, change: (edit) => toggleBlock(edit, 'ordered') },
  { label: 'document.block.quote', icon: TextQuote, change: (edit) => toggleBlock(edit, 'quote') },
  { label: 'document.link', icon: Link2, change: toggleLink },
]

/**
 * The bar over the keyboard while a writing block's source is edited: the
 * marks of the web's DocumentBubble, as Markdown at the selection, and undo
 * and redo held at the end.
 */
export function EditorBar({
  disabled,
  canUndo,
  canRedo,
  onFormat,
  onUndo,
  onRedo,
}: {
  /** The title has the caret: there is nothing to format. */
  disabled: boolean
  canUndo: boolean
  canRedo: boolean
  onFormat: (change: (edit: Edit) => Edit) => void
  onUndo: () => void
  onRedo: () => void
}) {
  const { t } = useTranslation()
  const colors = useColors()
  const button = (label: ParseKeys, Icon: LucideIcon, onPress: () => void, off: boolean) => (
    <Press
      key={label}
      onPress={onPress}
      disabled={off}
      tint={colors.press}
      accessibilityRole="button"
      accessibilityLabel={t(label)}
      accessibilityState={{ disabled: off }}
      style={styles.button}
    >
      <Icon size={20} color={off ? colors.text3 : colors.text} />
    </Press>
  )
  return (
    <View style={[styles.bar, { borderTopColor: colors.line, backgroundColor: colors.bg }]} accessibilityRole="toolbar" accessibilityLabel={t('mobile.editor.toolbar')}>
      {/* "always": a press here must not take the caret out of the text. */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" contentContainerStyle={styles.formats}>
        {FORMATS.map((each) => button(each.label, each.icon, () => onFormat(each.change), disabled))}
      </ScrollView>
      <View style={[styles.history, { borderLeftColor: colors.line }]}>
        {button('mobile.editor.undo', Undo2, onUndo, !canUndo)}
        {button('mobile.editor.redo', Redo2, onRedo, !canRedo)}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', borderTopWidth: StyleSheet.hairlineWidth },
  formats: { paddingHorizontal: 4 },
  history: { flexDirection: 'row', borderLeftWidth: StyleSheet.hairlineWidth, paddingHorizontal: 4 },
  button: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
})
