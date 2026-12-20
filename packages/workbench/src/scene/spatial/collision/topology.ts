import {treeFor} from '../cache'
import {Matrix4, Vector3} from 'three'
import type {BufferGeometry, Triangle} from 'three'
import {budget, chargeBytes, scopedBudget, SpatialError} from '../types'
import type {Budget, SpatialObject} from '../types'
import {traverseSafely} from './result'
import type {CollisionReason} from './result'
import {triangleContact} from './triangle'

export interface MeshTopology {
  state:
    | 'CLOSED'
    | 'OPEN'
    | 'NON_MANIFOLD'
    | 'SELF_INTERSECTING'
    | 'DEGENERATE'
    | 'UNKNOWN'
  shellCount: number
  reason?: CollisionReason
}

export type MeshTopologyData = MeshTopology & {
  vertices: Vector3[]
  faces: Array<readonly [number, number, number] | undefined>
}
type Edge = {face: number; direction: number}

const cache = new WeakMap<
  BufferGeometry,
  {version: string; topology: MeshTopologyData}
>()
const identity = new Matrix4()

export function triangleCount(geometry: BufferGeometry): number {
  return (geometry.index?.count ?? geometry.attributes.position.count) / 3
}

export function resolveFace(
  object: SpatialObject,
  index: number,
  bvh = object.bvh,
) {
  return (
    (
      bvh as typeof bvh & {
        resolveTriangleIndex?: (i: number) => number
      }
    ).resolveTriangleIndex?.(index) ?? index
  )
}

function edgeKey(a: number, b: number) {
  return a < b ? `${a},${b}` : `${b},${a}`
}

function result(
  state: MeshTopology['state'],
  shellCount: number,
  vertices: Vector3[],
  faces: MeshTopologyData['faces'],
  reason?: CollisionReason,
): MeshTopologyData {
  return {state, shellCount, vertices, faces, reason}
}

function invalidContact(
  a: Triangle,
  b: Triangle,
  shared: number[],
  vertices: Vector3[],
  epsilon: number,
) {
  // 锐角共顶点在膨胀裁剪后会出现虚假的长线段。
  const hit = triangleContact(a, b, shared.length === 1 ? 0 : epsilon)
  if (!hit) return false
  if (shared.length === 0) return true
  if (shared.length === 2) return hit.coplanarArea
  return (
    hit.diameter > epsilon * 8 ||
    hit.point.distanceTo(vertices[shared[0]]) > epsilon * 8
  )
}

function selfIntersects(
  object: SpatialObject,
  faces: MeshTopologyData['faces'],
  vertices: Vector3[],
  tick: (cost: number) => void,
) {
  const {min, max} = object.geometry.boundingBox!
  const magnitude = Math.max(
    ...min.toArray().map(Math.abs),
    ...max.toArray().map(Math.abs),
  )
  const epsilon = Math.max(Number.MIN_VALUE, magnitude * Number.EPSILON * 16)
  let intersects = false
  traverseSafely((guard) => {
    intersects = treeFor(object.geometry, tick).bvhcast(object.bvh, identity, {
      intersectsTriangles: (a, b, i, j) =>
        guard(() => {
          if (i >= j) return false
          tick(1)
          const first = faces[resolveFace(object, i)]
          const second = faces[resolveFace(object, j)]
          if (!first || !second) return false
          const shared = first.filter((vertex) => second.includes(vertex))
          return invalidContact(a, b, shared, vertices, epsilon)
        }),
    })
  })
  return intersects
}

function buildTopology(
  object: SpatialObject,
  tick: (cost: number) => void,
): MeshTopologyData {
  const {geometry} = object
  const positions = geometry.attributes.position
  const start = geometry.drawRange.start / 3
  const end = Math.min(
    triangleCount(geometry),
    start + geometry.drawRange.count / 3,
  )
  const box = geometry.boundingBox!
  const weld = box
    .getSize(new Vector3())
    .multiplyScalar(1e-10)
    .max(new Vector3(1e-300, 1e-300, 1e-300))
  const vertexIds = new Map<string, number>()
  const positionIds = new Map<number, number>()
  const vertices: Vector3[] = []
  const edges = new Map<string, Edge[]>()
  const uniqueFaces = new Set<string>()
  const incident: number[][] = []
  const faces: MeshTopologyData['faces'] = []
  let degenerate = false

  function assignVertex(index: number) {
    const stored = positionIds.get(index)
    if (stored !== undefined) return stored
    const point = new Vector3().fromBufferAttribute(positions, index)
    const cell = point.clone().sub(box.min).divide(weld)
    const key = cell.toArray().map(Math.round).join(',')
    let id = vertexIds.get(key)
    if (id === undefined) {
      id = vertices.length
      vertices.push(point)
      incident.push([])
      vertexIds.set(key, id)
    }
    positionIds.set(index, id)
    return id
  }

  for (let face = start; face < end; face++) {
    tick(1)
    const corner = (offset: number) => {
      const index = face * 3 + offset
      return assignVertex(geometry.index?.getX(index) ?? index)
    }
    const corners = [corner(0), corner(1), corner(2)] as const
    const [a, b, c] = corners.map((id) => vertices[id])
    if (b.clone().sub(a).cross(c.clone().sub(a)).lengthSq() === 0) {
      degenerate = true
      continue
    }
    const faceKey = [...corners].sort((x, y) => x - y).join(',')
    if (uniqueFaces.has(faceKey)) {
      return result('NON_MANIFOLD', 0, vertices, faces, 'NON_MANIFOLD_MESH')
    }
    uniqueFaces.add(faceKey)
    faces[face] = corners
    for (let i = 0; i < 3; i++) {
      const a = corners[i]
      const b = corners[(i + 1) % 3]
      incident[a].push(face)
      const key = edgeKey(a, b)
      const adjacent = edges.get(key) ?? []
      adjacent.push({face, direction: a < b ? 1 : -1})
      if (adjacent.length > 2) {
        return result('NON_MANIFOLD', 0, vertices, faces, 'NON_MANIFOLD_MESH')
      }
      edges.set(key, adjacent)
    }
  }
  if (!uniqueFaces.size)
    return result('DEGENERATE', 0, vertices, faces, 'DEGENERATE_MESH')

  const orientation = new Map<number, number>()
  let shellCount = 0
  let open = false
  for (const [first, corners] of faces.entries()) {
    if (!corners || orientation.has(first)) continue
    shellCount++
    orientation.set(first, 1)
    const queue = [first]
    for (let i = 0; i < queue.length; i++) {
      tick(1)
      const face = queue[i]
      const ring = faces[face]!
      for (let edge = 0; edge < 3; edge++) {
        const pair = edges.get(edgeKey(ring[edge], ring[(edge + 1) % 3]))!
        if (pair.length === 1) {
          open = true
          continue
        }
        const [a, b] = pair
        const adjacent = a.face === face ? b.face : a.face
        const sign = -orientation.get(face)! * a.direction * b.direction
        const prior = orientation.get(adjacent)
        if (prior === undefined) {
          orientation.set(adjacent, sign)
          queue.push(adjacent)
        } else if (sign !== prior) {
          return result(
            'NON_MANIFOLD',
            shellCount,
            vertices,
            faces,
            'NON_MANIFOLD_MESH',
          )
        }
      }
    }
  }

  for (const [vertex, fan] of incident.entries()) {
    if (fan.length < 2) continue
    tick(1)
    const seen = new Set([fan[0]])
    const queue = [fan[0]]
    for (let i = 0; i < queue.length; i++) {
      const face = queue[i]
      for (const next of faces[face]!) {
        if (next === vertex) continue
        for (const item of edges.get(edgeKey(vertex, next))!) {
          if (seen.has(item.face)) continue
          seen.add(item.face)
          queue.push(item.face)
        }
      }
    }
    if (seen.size !== fan.length) {
      return result(
        'NON_MANIFOLD',
        shellCount,
        vertices,
        faces,
        'NON_MANIFOLD_MESH',
      )
    }
  }
  if (selfIntersects(object, faces, vertices, tick)) {
    return result(
      'SELF_INTERSECTING',
      shellCount,
      vertices,
      faces,
      'SELF_INTERSECTING_MESH',
    )
  }
  if (open) return result('OPEN', shellCount, vertices, faces, 'OPEN_MESH')
  if (degenerate)
    return result('DEGENERATE', shellCount, vertices, faces, 'DEGENERATE_MESH')
  return result('CLOSED', shellCount, vertices, faces)
}

export function meshTopology(
  object: SpatialObject,
  tick: (cost: number) => void,
  options?: Budget,
) {
  const {geometry, geometryVersion} = object
  const previous = cache.get(geometry)
  if (previous?.version === geometryVersion) return previous.topology
  if (options) {
    const faces = Math.min(
      triangleCount(geometry),
      geometry.drawRange.count / 3,
    )
    chargeBytes(options, 512 * faces + 64 * geometry.attributes.position.count)
  }
  const topology = buildTopology(object, tick)
  cache.set(geometry, {version: geometryVersion, topology})
  return topology
}

export function classifyMeshTopology(
  object: SpatialObject,
  options: Budget = {},
): MeshTopology {
  try {
    const context = scopedBudget(options)
    const {state, shellCount, reason} = meshTopology(
      object,
      budget(context),
      context,
    )
    return {state, shellCount, reason}
  } catch (error) {
    if (error instanceof SpatialError && error.code === 'BUDGET_EXCEEDED') {
      return {state: 'UNKNOWN', shellCount: 0, reason: 'BUDGET_EXCEEDED'}
    }
    throw error
  }
}
