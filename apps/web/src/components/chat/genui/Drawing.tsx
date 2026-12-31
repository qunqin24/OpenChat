import { useMemo } from 'react'

import { shapesOf, viewBoxOf, type Paint, type Shape } from '@openchat/chat-core/genui/drawing'
import type { UINode } from '@openchat/chat-core/genui/resolve'

/** The theme's colours, by the names a drawing uses (genui.css). */
const paint = (name: Paint) => (name.startsWith('series') ? `var(--n-chart-${name.slice(6)})` : `var(--n-draw-${name})`)

/** The answer's own drawing (`svg` in the catalogue), from shapes already checked. */
export function Drawing({ viewBox, label, caption, nodes }: { viewBox: string; label: string; caption: string; nodes: UINode[] }) {
  const box = viewBoxOf(viewBox)
  const shapes = useMemo(() => shapesOf(nodes, paint), [nodes])
  if (!box) return null
  return (
    <figure className="n-ui-drawing">
      <svg
        viewBox={`${box.x} ${box.y} ${box.width} ${box.height}`}
        role="img"
        aria-label={label}
        // Drawn up to twice its own size, so its labels stay near the text's.
        style={{ maxWidth: Math.max(280, box.width * (box.width < 280 ? 5 : 1.6)), aspectRatio: `${box.width} / ${box.height}` }}
      >
        {shapes.map(draw)}
      </svg>
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  )
}

function draw({ key, type: Tag, attributes, text, children }: Shape) {
  return (
    <Tag key={key} {...attributes}>
      {Tag === 'g' ? children.map(draw) : text}
    </Tag>
  )
}
