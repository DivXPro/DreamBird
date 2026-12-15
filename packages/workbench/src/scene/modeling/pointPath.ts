import {Vector3, type Matrix4, type Vector2} from 'three'
import {workplane} from './ground'
import type {EditableCommand, EditableRecord} from './editable'
import type {Normal} from './profileDrawModel'

export type PointTarget = {id?: number; point: Vector3}

// Sum oriented triangle areas relative to the first corner. The first
// three corners can be collinear and a concave face may have reflex angles.
export function faceWorkplane(mesh: EditableRecord, id?: number) {
  if (id === undefined) return
  const face = mesh.faces.find((f) => f.id === id)
  if (!face || face.vertices.length < 3) return
  const positions = new Map(mesh.vertices.map((v) => [v.id, v.position]))
  const ring: Vector3[] = []
  for (const vertex of face.vertices) {
    const p = positions.get(vertex)
    if (!p) return
    ring.push(new Vector3().fromArray(p))
  }
  const origin = ring[0].clone()
  for (const p of ring) p.sub(origin)
  const normal = new Vector3()
  for (let i = 2; i < ring.length; i++)
    normal.add(new Vector3().crossVectors(ring[i - 1], ring[i]))
  if (!normal.lengthSq()) return
  normal.normalize()
  if (ring.some((p) => Math.abs(p.dot(normal)) > 1e-7)) return
  return workplane(origin, normal)
}

// Clicking a pending point again closes a wire using the same vertex. Only
// snap to this plane, so projected vertices on a parallel face stay separate.
export function snapPointTarget(
  hit: Vector3,
  cursor: Vector2,
  axis: Normal,
  project: (point: Vector3) => Vector2,
  targets: PointTarget[],
  frame?: Matrix4,
) {
  // The face frame maps its XZ grid back to the editable mesh. Test depth
  // before projecting, and preserve the original target object on a hit.
  const normal = frame && new Vector3().setFromMatrixColumn(frame, 1)
  const depth =
    frame && normal ? hit.clone().applyMatrix4(frame).dot(normal) : hit[axis]
  let distance = 8 ** 2
  let closest: PointTarget | undefined
  for (const target of targets) {
    const height = normal ? target.point.dot(normal) : target.point[axis]
    if (Math.abs(height - depth) > 1e-7) continue
    const d = project(target.point).distanceToSquared(cursor)
    if (d < distance) {
      distance = d
      closest = target
    }
  }
  if (closest) return closest
  const point = hit.clone()
  for (const a of ['x', 'y', 'z'] as const)
    if (a !== axis) point[a] = Number(point[a].toFixed(2))
  if (frame) point.applyMatrix4(frame)
  return targets.find((t) => t.point.equals(point)) ?? {point}
}

// The kernel uses one monotonically increasing ID space. Create all new
// vertices first, before any edge can consume an ID in the same transaction.
export function pointPath(
  mesh: EditableRecord,
  path: PointTarget[],
  chain: boolean,
) {
  const commands: EditableCommand[] = []
  const pending = new Map<PointTarget, number>()
  const ids = path.map((target) => {
    const id = target.id ?? pending.get(target)
    if (id !== undefined) return id
    const next = mesh.nextId + pending.size
    pending.set(target, next)
    commands.push({op: 'createVertex', position: target.point.toArray()})
    return next
  })
  if (chain) {
    const key = (a: number, b: number) => (a < b ? a + ':' + b : b + ':' + a)
    const seen = new Set(mesh.edges.map(({vertices: [a, b]}) => key(a, b)))
    for (let i = 1; i < path.length; i++) {
      const a = ids[i - 1],
        b = ids[i]
      if (path[i - 1].point.equals(path[i].point) || seen.has(key(a, b)))
        continue
      seen.add(key(a, b))
      commands.push({op: 'connect', vertices: [a, b]})
    }
  }
  return {commands, vertices: [...new Set(ids)]}
}
