import type {Packet} from './kernel'

export type EdgeSelection = 'loop' | 'ring'

type Edge = {
  id: number
  a: string
  b: string
  faces: Set<number>
}

// Work in the authored cage, welding render seams by position just as picking
// does. Never infer connections from angles or from triangulation diagonals.
export function edgeSelection(
  topology: Pick<
    Packet,
    'positions' | 'indices' | 'edgeEndpoints' | 'triangleToFace'
  >,
  anchors: number[],
  kind: EdgeSelection,
): number[] {
  const {positions, edgeEndpoints, indices, triangleToFace} = topology
  const key = (a: string, b: string) => (a < b ? a + '|' + b : b + '|' + a)
  const vertices: string[] = []
  const vertex = (i: number) =>
    (vertices[i] ??= positions.subarray(i * 3, i * 3 + 3).join())
  const edges = new Map<string, Edge>()
  const incident = new Map<string, Edge[]>()
  const boundaries = new Map<number, Edge[]>()
  for (let i = 0; i < edgeEndpoints.length; i += 2) {
    const a = vertex(edgeEndpoints[i]),
      b = vertex(edgeEndpoints[i + 1])
    if (a === b || edges.has(key(a, b))) continue
    const edge: Edge = {id: i / 2 + 1, a, b, faces: new Set()}
    edges.set(key(a, b), edge)
    for (const v of [a, b]) {
      let list = incident.get(v)
      if (!list) incident.set(v, (list = []))
      list.push(edge)
    }
  }
  const seed = edges.get(
    key(anchors.slice(0, 3).join(), anchors.slice(3).join()),
  )
  if (!seed) return []
  triangleToFace.forEach((face, i) => {
    for (let j = 0; j < 3; j++) {
      const a = vertex(indices[3 * i + j])
      const b = vertex(indices[3 * i + ((j + 1) % 3)])
      const edge = edges.get(key(a, b))
      if (!edge || edge.faces.has(face)) continue
      edge.faces.add(face)
      let list = boundaries.get(face)
      if (!list) boundaries.set(face, (list = []))
      list.push(edge)
    }
  })

  // The Set iterator visits newly added edges and terminates on closed rings.
  const selection = new Set([seed])
  for (const edge of selection) {
    if (edge.faces.size > 2) continue
    if (kind === 'ring') {
      for (const face of edge.faces) {
        const sides = boundaries.get(face)!
        if (sides.length !== 4) continue
        const opposite = sides.filter(
          ({a, b}) =>
            a !== edge.a && a !== edge.b && b !== edge.a && b !== edge.b,
        )
        if (opposite.length === 1) selection.add(opposite[0])
      }
    } else {
      for (const v of [edge.a, edge.b]) {
        const fan = incident.get(v)!
        // At a regular vertex the two adjacent edges share a face with
        // the incoming edge. A pole has no unique continuation.
        if (fan.length !== 4 || fan.some((e) => e.faces.size !== 2)) continue
        const opposite = fan.filter((e) =>
          [...edge.faces].every((face) => !e.faces.has(face)),
        )
        if (opposite.length === 1) selection.add(opposite[0])
      }
    }
  }
  return Array.from(selection, (edge) => edge.id)
}
