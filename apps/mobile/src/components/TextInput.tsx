import type { ComponentRef, Ref } from 'react'
import { TextInput as NativeTextInput, type TextInputProps } from 'react-native'

import { useColors } from '@/theme'

/** What a ref to a field gives: focus, blur and the like. */
export type InputHandle = ComponentRef<typeof NativeTextInput>

/**
 * The system's field with the caret and the selection in the app's own ink:
 * left alone, Android draws both in its theme's green.
 */
export function TextInput(props: Omit<TextInputProps, 'ref'> & { ref?: Ref<InputHandle> }) {
  const colors = useColors()
  return <NativeTextInput cursorColor={colors.text} selectionHandleColor={colors.text} selectionColor={colors.selection} {...props} />
}
