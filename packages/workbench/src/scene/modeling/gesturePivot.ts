import {Vector3, type Matrix4} from 'three'
import type {Packet} from './kernel'
import type {SelectionPivot} from './document'
import type {ViewportSettings} from '../viewportSettings'

export function centroid(anchors: number[]) {
  const center = new Vector3()
  for (let i = 0; i < anchors.length; i += 3)
    center.add(new Vector3().fromArray(anchors, i))
  return center.multiplyScalar(3 / anchors.length)
}

// Each selected feature shares one pivot with any other feature welded to
// it. Save membership, not world positions, for parametric modifier replay.
export function selectionPivot(
  anchors: number[],
  parts: number[][],
  inverse: Matrix4,
  {pivot, cursor}: ViewportSettings,
  vertexTopology?: Pick<Packet, 'positions' | 'edgeEndpoints'>,
): {center: Vector3; selectionPivot?: SelectionPivot} {
  if (pivot === 'cursor') {
    const center = new Vector3(...cursor).applyMatrix4(inverse)
    return {center, selectionPivot: {kind: pivot, values: center.toArray()}}
  }
  const center = centroid(anchors)
  if (pivot === 'median' || parts.length < 2) return {center}

  const indices = new Map<string, number>()
  for (let i = 0; i < anchors.length; i += 3)
    indices.set(anchors.slice(i, i + 3).join(), i / 3)
  const index = (part: number[], offset: number) =>
    indices.get(part.slice(offset, offset + 3).join())!
  if (pivot === 'active') {
    const last = parts[parts.length - 1]
    const values = new Array<number>(indices.size).fill(0)
    for (let i = 0; i < last.length; i += 3) values[index(last, i)] = 1
    return {center: centroid(last), selectionPivot: {kind: pivot, values}}
  }
  const parents = Array.from(indices.values())
  function root(i: number) {
    while (parents[i] !== i) {
      parents[i] = parents[parents[i]]
      i = parents[i]
    }
    return i
  }
  for (const part of parts) {
    const first = root(index(part, 0))
    for (let i = 3; i < part.length; i += 3)
      parents[root(index(part, i))] = first
  }
  // In vertex mode an edge belongs to the selection when both endpoints
  // do. Do not connect separate face or edge selections across unpicked edges.
  if (vertexTopology) {
    const {positions, edgeEndpoints} = vertexTopology
    const vertex = (i: number) =>
      indices.get(
        new Vector3()
          .fromArray(positions, 3 * i)
          .toArray()
          .join(),
      )
    for (let i = 0; i < edgeEndpoints.length; i += 2) {
      const a = vertex(edgeEndpoints[i]),
        b = vertex(edgeEndpoints[i + 1])
      if (a !== undefined && b !== undefined) parents[root(b)] = root(a)
    }
  }
  const groups = new Map<number, number>()
  const values = parents.map((_, i) => {
    const id = root(i)
    if (!groups.has(id)) groups.set(id, groups.size)
    return groups.get(id)!
  })
  return groups.size === 1
    ? {center}
    : {center, selectionPivot: {kind: pivot, values}}
}
