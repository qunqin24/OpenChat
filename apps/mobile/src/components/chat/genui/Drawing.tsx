import { useMemo, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import Svg, { Circle, Ellipse, G, Line, Path, Polygon, Polyline, Rect, Text as SvgText } from 'react-native-svg'

import { shapesOf, viewBoxOf, type Paint, type Shape } from '@openchat/chat-core/genui/drawing'
import type { UINode } from '@openchat/chat-core/genui/resolve'

import { useColors, type Colors } from '@/theme'

const paintWith = (colors: Colors) => (name: Paint): string => {
  switch (name) {
    case 'text':
      return colors.text
    case 'muted':
      return colors.text2
    case 'line':
      return colors.text3
    case 'surface':
      return colors.bubble
    case 'background':
      return colors.bg
    case 'info':
    case 'success':
    case 'warning':
      return colors[name]
    case 'danger':
      return colors.errInk
    default:
      return colors.chart[Number(name.slice(6)) - 1] ?? colors.text
  }
}

/** The answer's own drawing (the web's genui/Drawing.tsx), from shapes already checked. */
export function Drawing({ viewBox, label, caption, nodes }: { viewBox: string; label: string; caption: string; nodes: UINode[] }) {
  const colors = useColors()
  const [width, setWidth] = useState(0)
  const box = viewBoxOf(viewBox)
  const shapes = useMemo(() => shapesOf(nodes, paintWith(colors)), [nodes, colors])
  if (!box) return null
  return (
    <View style={styles.figure} onLayout={(event) => setWidth(event.nativeEvent.layout.width)} accessible accessibilityRole="image" accessibilityLabel={label}>
      {width > 0 ? (
        <Svg width={width} height={Math.min(560, (width * box.height) / box.width)} viewBox={`${box.x} ${box.y} ${box.width} ${box.height}`}>
          {/* What a shape is not told: ink that shows on the page, as the web's stylesheet has it. */}
          <G fill={colors.text}>{shapes.map(draw)}</G>
        </Svg>
      ) : null}
      {caption ? <Text style={[styles.caption, { color: colors.text2 }]}>{caption}</Text> : null}
    </View>
  )
}

function draw({ key, type, attributes, text, children }: Shape) {
  // The attributes are the ones each shape takes, checked by name in chat-core.
  const a = attributes as Record<string, never>
  switch (type) {
    case 'g':
      return <G key={key} {...a}>{children.map(draw)}</G>
    case 'line':
      return <Line key={key} {...a} />
    case 'rect':
      return <Rect key={key} {...a} />
    case 'circle':
      return <Circle key={key} {...a} />
    case 'ellipse':
      return <Ellipse key={key} {...a} />
    case 'path':
      return <Path key={key} {...a} />
    case 'polyline':
      return <Polyline key={key} {...a} />
    case 'polygon':
      return <Polygon key={key} {...a} />
    case 'text':
      return <SvgText key={key} {...a}>{text}</SvgText>
  }
}

const styles = StyleSheet.create({
  figure: { gap: 8 },
  caption: { fontSize: 13, lineHeight: 18, textAlign: 'center' },
})
