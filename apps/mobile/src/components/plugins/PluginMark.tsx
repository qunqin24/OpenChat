import type { Plugin } from '@openchat/api-client'
import { StyleSheet, Text, View } from 'react-native'
import Svg, { Path } from 'react-native-svg'

import { glyphColor } from '@openchat/chat-core/plugin-icon'

import { useColors } from '@/theme'

/** A plugin's mark: its brand icon, or its letters, on its colour (the web's PluginMark). */
export function PluginMark({ plugin, size }: { plugin: Plugin; size: number }) {
  const colors = useColors()
  const ink = plugin.iconColor ? plugin.iconInk || glyphColor(plugin.iconColor) : colors.text
  const glyph = Math.round(size * 0.56)
  return (
    <View
      style={[styles.mark, { width: size, height: size, borderRadius: size * 0.28, backgroundColor: plugin.iconColor || colors.field }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {plugin.iconPath ? (
        // A mark that is a badge of its own runs past the 24 x 24 box to fill the tile.
        <Svg width={glyph} height={glyph} viewBox="0 0 24 24" fill={ink} style={styles.glyph}>
          <Path d={plugin.iconPath} />
        </Svg>
      ) : (
        <Text style={{ color: ink, fontSize: Math.round(size * 0.42), fontWeight: '600' }}>{plugin.iconText || plugin.name.slice(0, 1)}</Text>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  mark: { alignItems: 'center', justifyContent: 'center' },
  glyph: { overflow: 'visible' },
})
