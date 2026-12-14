import type {Dimensions, Shape} from './document'

// A construction corner has a semantic id even when its position changes.
// Derived patches use exact welded anchors, never nearest-point recovery.
export function constructionVertices(shape: Shape, size: Dimensions) {
  const result = new Map<string, number[]>()
  const add = (key: string, x: number, y: number, z: number) =>
    result.set(key, [x, y, z].map(Math.fround))
  if (shape.kind === 'profile') {
    for (const p of shape.points) {
      add(p.id + ':0', p.x, 0, p.z)
      add(p.id + ':1', p.x, size.height, p.z)
    }
  } else {
    const corners = (
      id: string,
      x: number,
      y: number,
      w: number,
      h: number,
    ) => {
      for (let i = 0; i < 8; i++)
        add(
          id + ':' + i,
          x + (i & 1 ? w : -w) / 2,
          y + (i & 2 ? h : 0),
          (i & 4 ? size.depth : -size.depth) / 2,
        )
    }
    corners('box', 0, 0, size.width, size.height)
    for (const c of shape.openings ?? [])
      if (c.enabled) corners(c.id, c.centerX, c.bottom, c.width, c.height)
  }
  return result
}

export function referenceSelection(
  shape: Shape,
  size: Dimensions,
  anchors: number[],
) {
  if (shape.effects?.some((e) => e.enabled)) return {anchors}
  const index = new Map<string, string>()
  constructionVertices(shape, size).forEach((p, k) => index.set(p.join(), k))
  const refs: string[] = []
  for (let i = 0; i < anchors.length; i += 3) {
    const id = index.get(anchors.slice(i, i + 3).join())
    if (!id) return {anchors}
    refs.push(id)
  }
  return {anchors, refs}
}
