import {Matrix3, Vector3} from 'three'
import {appendEffect, type Shape, type MeshEditOp} from './document'
import type {Packet} from './kernel'
import type {FaceSelection} from './selection'
import type {Gesture} from './gesture'
import {referenceSelection} from './references'
import {duplicateWires, isWires, wireIndices} from './wires'

type Pick = NonNullable<ReturnType<FaceSelection['read']>>

export function duplicateFaces(
  shape: Shape,
  pick: Pick,
  packet: Packet,
  delta: number[],
): Shape {
  if (
    pick.mode !== 'face' ||
    !pick.parts?.length ||
    pick.parts.length > 64 ||
    !delta.some(Boolean)
  )
    return shape
  return appendEffect(shape, {
    kind: 'duplicateFaces',
    ...referenceSelection(packet, pick.parts.flat()),
    parts: pick.parts.map((p) => p.length / 3),
    delta,
  })
}

export function duplicateSelection(g: Gesture, delta: number[]): Shape {
  const {shape, pick, packet} = g
  if (
    !pick.parts?.length ||
    !delta.every(Number.isFinite) ||
    !delta.some(Boolean)
  )
    return shape
  if (pick.mode === 'face') return duplicateFaces(shape, pick, packet, delta)
  const wires = duplicateWires(shape.wires, pick.mode, pick.parts, delta)
  if (!isWires(wires)) return shape
  return {...shape, wires}
}

// Loose vertices have no incident polygons. Transform them in the same
// operation basis and about the same pivot as a surface selection.
export function transformWires(g: Gesture, next: Shape): Shape | undefined {
  const {shape, packet, pick, wirePick} = g
  if (!wirePick || !shape.wires || !pick.parts || pick.mode === 'face')
    return next
  const op = next.effects?.at(-1)
  if (
    !op ||
    (op.kind !== 'move' && op.kind !== 'scale' && op.kind !== 'rotate')
  )
    return
  const selected = new Set<number>()
  const surface = new Map<string, number[]>()
  const {vertices, edges} = shape.wires
  wirePick.forEach((id, i) => {
    if (id < 0) {
      const part = pick.parts![i]
      for (let j = 0; j < part.length; j += 3) {
        const point = part.slice(j, j + 3)
        surface.set(point.join(), point)
      }
    } else if (pick.mode === 'edge') {
      for (const v of edges[id]) selected.add(v)
    } else selected.add(id)
  })
  const result = vertices.slice()
  if (op.kind === 'move') {
    for (const i of selected)
      result[i] = vertices[i].map((v, j) => Math.fround(v + op.delta[j]))
  } else {
    const matrix = new Matrix3()
    if (op.basis) matrix.fromArray(op.basis)
    const inv = matrix.clone().invert()
    const axis = new Vector3().setComponent('XYZ'.indexOf(op.axis[0]), 1)
    const centers = new Map<number, Vector3>()
    if (op.pivot?.kind === 'individual') {
      if (surface.size) return
      const index = new Map<string, number>()
      const counts = new Map<number, number>()
      const a = pick.anchors!
      for (let j = 0; j < a.length; j += 3) {
        const group = op.pivot.values[j / 3]
        index.set(a.slice(j, j + 3).join(), group)
        const center = centers.get(group) ?? new Vector3()
        centers.set(group, center.add(new Vector3().fromArray(a, j)))
        counts.set(group, (counts.get(group) ?? 0) + 1)
      }
      for (const [id, c] of centers) c.divideScalar(counts.get(id)!)
      const groups = new Map(centers)
      centers.clear()
      for (const i of selected)
        centers.set(i, groups.get(index.get(vertices[i].join())!)!)
    }
    for (const i of selected) {
      const center = centers.get(i) ?? g.center
      const v = new Vector3()
        .fromArray(vertices[i])
        .sub(center)
        .applyMatrix3(matrix)
      if (op.kind === 'rotate')
        v.applyAxisAngle(axis, (op.angle * Math.PI) / 180)
      else
        for (const ax of op.axis) {
          const j = 'XYZ'.indexOf(ax)
          v.setComponent(j, v.getComponent(j) * op.factor)
        }
      result[i] = v.applyMatrix3(inv).add(center).toArray().map(Math.fround)
    }
  }
  const wires = {vertices: result, edges}
  if (!isWires(wires)) return
  if (!surface.size) return {...shape, wires}
  const refs = referenceSelection(packet, Array.from(surface.values()).flat())
  const replacement = {...op, ...refs}
  if (!refs.refs) delete replacement.refs
  if (replacement.kind !== 'move')
    replacement.pivot = {kind: 'cursor', values: g.center.toArray()}
  return {...next, wires, effects: [...next.effects!.slice(0, -1), replacement]}
}

export function selectedWires(
  packet: Packet,
  pick: ReturnType<FaceSelection['capture']>,
) {
  if (!packet?.wires || !pick || pick.mode === 'face') return
  const indices = wireIndices(packet, pick.mode, pick.ids)
  return indices.some((i) => i >= 0) ? indices : undefined
}

export function deleteWires(shape: Shape, op: MeshEditOp, indices: number[]) {
  if (
    !shape.wires ||
    !['deleteVertices', 'deleteEdges'].includes(op) ||
    indices.some((i) => i < 0)
  )
    return
  const remove = new Set(indices)
  const {vertices, edges} = shape.wires
  if (op === 'deleteEdges') {
    // Deleting an edge leaves the endpoints available as loose vertices.
    return {
      ...shape,
      wires: {vertices, edges: edges.filter((_, i) => !remove.has(i))},
    }
  }
  const map = new Map<number, number>()
  const points = vertices.filter((_, i) => {
    if (remove.has(i)) return false
    map.set(i, map.size)
    return true
  })
  const remaining = edges
    .filter(([a, b]) => map.has(a) && map.has(b))
    .map(([a, b]) => [map.get(a)!, map.get(b)!])
  return {
    ...shape,
    wires: points.length ? {vertices: points, edges: remaining} : undefined,
  }
}
