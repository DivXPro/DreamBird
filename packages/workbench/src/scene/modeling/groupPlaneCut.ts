import {Plane, Vector3, type Matrix4} from 'three'
import {appendEffect, maxEffects, type Axis, type Shape} from './document'
import type {Packet} from './kernel'
import type {MeshGesture} from './multiEdit'

type Cut = {kind: 'planeCut'; axis: Axis; offset: number}
const axes = ['X', 'Y', 'Z'] as const
const epsilon = 1e-9

// An oblique local slice cannot be expressed by the axis-only plane effect.
// Intersect the frozen triangles, weld their shared crossings and trace one
// knife path per contour. Branching intersections are ambiguous, so reject
// the sample instead of choosing an arbitrary route through the vertex.
function contours({positions, indices}: Packet, distances: number[]) {
  const points = new Map<string, Vector3>()
  const neighbors = new Map<Vector3, Set<Vector3>>()
  function crossing(a: number, b: number) {
    if (distances[a] > 0) [a, b] = [b, a]
    const start = new Vector3().fromArray(positions, a * 3)
    const end = new Vector3().fromArray(positions, b * 3)
    // Render seams duplicate vertices. Key by endpoint positions before
    // interpolation so neighboring triangles share the exact same point.
    const key =
      distances[a] === 0
        ? String(start.toArray())
        : start.toArray() + '/' + end.toArray()
    const point = points.get(key)
    if (point) return point
    const p = start.lerp(end, distances[a] / (distances[a] - distances[b]))
    points.set(key, p)
    neighbors.set(p, new Set())
    return p
  }
  for (let i = 0; i < indices.length; i += 3) {
    const ends: Vector3[] = []
    for (let j = 0; j < 3; j++) {
      const a = indices[i + j],
        b = indices[i + ((j + 1) % 3)]
      if (distances[a] > 0 !== distances[b] > 0) ends.push(crossing(a, b))
    }
    const [a, b] = ends
    if (a === b) continue
    neighbors.get(a)!.add(b)
    neighbors.get(b)!.add(a)
  }
  for (const edges of neighbors.values()) if (edges.size > 2) return
  const paths: number[][] = []
  // Walk open paths from endpoints first, then any remaining cycles.
  for (const degree of [1, 2]) {
    for (const [start, edges] of neighbors) {
      if (edges.size !== degree) continue
      const anchors = start.toArray()
      let point = start
      while (neighbors.get(point)!.size) {
        const next: Vector3 = neighbors.get(point)!.values().next().value!
        neighbors.get(point)!.delete(next)
        neighbors.get(next)!.delete(point)
        anchors.push(...next.toArray())
        if (anchors.length > 512 * 3) return
        point = next
      }
      paths.push(anchors)
    }
  }
  return paths
}

function slice(shape: Shape, packet: Packet, plane: Plane, matrix: Matrix4) {
  if (!matrix.determinant()) return
  const local = plane.clone().applyMatrix4(matrix.clone().invert())
  const {normal, constant} = local
  const distances: number[] = []
  let positive = false,
    negative = false
  const point = new Vector3()
  for (let i = 0; i < packet.positions.length; i += 3) {
    const d = local.distanceToPoint(point.fromArray(packet.positions, i))
    positive ||= d > epsilon
    negative ||= d < -epsilon
    distances.push(Math.abs(d) <= epsilon ? 0 : d)
  }
  if (!positive || !negative) return shape
  if ((shape.effects?.length ?? 0) >= maxEffects) return
  for (const [i, axis] of axes.entries()) {
    if (normal.clone().setComponent(i, 0).length() < 1e-12)
      return appendEffect(shape, {
        kind: 'planeCut',
        axis,
        offset: -constant / normal.getComponent(i),
      })
  }
  const paths = contours(packet, distances)
  if (!paths || (shape.effects?.length ?? 0) + paths.length > maxEffects) return
  for (const anchors of paths)
    shape = appendEffect(shape, {kind: 'meshEdit', op: 'knife', anchors})
  return shape
}

export function groupPlaneEdits(g: MeshGesture, effect: Cut) {
  if (!g.members || !g.matrix.determinant() || !Number.isFinite(effect.offset))
    return []
  const normal = new Vector3().setComponent(axes.indexOf(effect.axis), 1)
  const world = new Plane(normal, -effect.offset).applyMatrix4(g.matrix)
  const edits = []
  let changed = false
  for (const {controller, revision, size, shape, packet, matrix} of g.members) {
    const next = slice(shape, packet, world, matrix)
    if (!next) return []
    changed ||= next !== shape
    edits.push({controller, revision, solid: {shape: next, size}})
  }
  return changed ? edits : []
}
