import {Matrix3, Vector3} from 'three'
import {meshDistance} from '../distance'
import {moved} from '../geometry'
import type {SpatialObject} from '../types'
import {direction, tolerance, unknown, witnessed} from './result'
import type {CollisionResult} from './result'
import type {MeshTopologyData} from './topology'

type Convex = {vertices: Vector3[]; normals: Vector3[]; edges: Vector3[]}
type Tick = (cost: number) => void

const convexCache = new WeakMap<MeshTopologyData, Convex | null>()
const maxFaces = 96

function axisKey(axis: Vector3) {
  const leading = axis.x || axis.y || axis.z
  return axis
    .toArray()
    .map((value) => (leading < 0 ? -value : value))
    .join(',')
}

function certify(topology: MeshTopologyData, tick: Tick): Convex | null {
  const cached = convexCache.get(topology)
  if (cached !== undefined) return cached
  const convex = certifyUncached(topology, tick)
  convexCache.set(topology, convex)
  return convex
}

function certifyUncached(
  {state, shellCount, vertices, faces}: MeshTopologyData,
  tick: Tick,
) {
  if (state !== 'CLOSED' || shellCount !== 1 || faces.length > maxFaces)
    return null
  const normals = new Map<string, Vector3>()
  const edges = new Map<string, Vector3>()
  const reference = vertices[0]
  const center = vertices
    .reduce(
      (sum, point) => sum.add(point.clone().sub(reference)),
      new Vector3(),
    )
    .divideScalar(vertices.length)
  const radius = Math.max(
    ...vertices.map((point) => point.distanceTo(reference)),
  )
  const error = radius * Number.EPSILON * 32
  const relative = new Vector3()
  for (const face of faces) {
    if (!face) continue
    tick(vertices.length)
    const [a, b, c] = face.map((id) => vertices[id])
    const edgeA = b.clone().sub(a)
    const edgeB = c.clone().sub(a)
    const normal = edgeA.clone().cross(edgeB).normalize()
    const centerSide =
      center.dot(normal) - relative.subVectors(a, reference).dot(normal)
    if (Math.abs(centerSide) <= error) return null
    if (centerSide > 0) normal.negate()
    if (
      vertices.some(
        (point) => relative.subVectors(point, a).dot(normal) > error,
      )
    )
      return null
    normals.set(axisKey(normal), normal)
    for (const edge of [edgeA, edgeB, c.clone().sub(b)]) {
      edge.normalize()
      edges.set(axisKey(edge), edge)
    }
  }
  return {vertices, normals: [...normals.values()], edges: [...edges.values()]}
}

function worldConvex(
  shape: Convex,
  object: SpatialObject,
  origin: Vector3,
): Convex {
  const normalMatrix = new Matrix3().getNormalMatrix(object.world)
  return {
    vertices: shape.vertices.map((vertex) =>
      vertex.clone().applyMatrix4(object.world).sub(origin),
    ),
    normals: shape.normals.map((normal) =>
      normal.clone().applyMatrix3(normalMatrix).normalize(),
    ),
    edges: shape.edges.map((edge) =>
      edge.clone().transformDirection(object.world),
    ),
  }
}

function projection(vertices: Vector3[], axis: Vector3) {
  let min = Infinity
  let max = -Infinity
  for (const vertex of vertices) {
    const value = vertex.dot(axis)
    min = Math.min(min, value)
    max = Math.max(max, value)
  }
  return {min, max}
}

export function collideConvex(
  a: SpatialObject,
  b: SpatialObject,
  topologyA: MeshTopologyData,
  topologyB: MeshTopologyData,
  tick: Tick,
): CollisionResult | undefined {
  const localA = certify(topologyA, tick)
  if (!localA) return
  const localB = certify(topologyB, tick)
  if (!localB) return
  const origin = a.bounds.getCenter(new Vector3())
  const worldA = worldConvex(localA, a, origin)
  const worldB = worldConvex(localB, b, origin)
  const center = direction(origin, b.bounds.getCenter(new Vector3()))
  const magnitude = Math.max(
    a.bounds.min.length(),
    a.bounds.max.length(),
    b.bounds.min.length(),
    b.bounds.max.length(),
  )
  const roundoff = Math.max(Number.MIN_VALUE, magnitude * Number.EPSILON * 16)
  const cache = new Map<
    string,
    {minA: number; maxA: number; minB: number; maxB: number}
  >()
  let depth = Infinity
  let normal = center
  let aContainsB = true
  let bContainsA = true

  function testAxis(axis: Vector3, owner?: 'a' | 'b') {
    if (axis.lengthSq() === 0) return true
    if ((axis.x || axis.y || axis.z) < 0) axis = axis.clone().negate()
    const key = axisKey(axis)
    let support = cache.get(key)
    if (!support) {
      tick(worldA.vertices.length + worldB.vertices.length)
      const first = projection(worldA.vertices, axis)
      const second = projection(worldB.vertices, axis)
      support = {
        minA: first.min,
        maxA: first.max,
        minB: second.min,
        maxB: second.max,
      }
      cache.set(key, support)
    }
    const {minA, maxA, minB, maxB} = support
    if (owner === 'a')
      aContainsB &&= minB >= minA - roundoff && maxB <= maxA + roundoff
    if (owner === 'b')
      bContainsA &&= minA >= minB - roundoff && maxA <= maxB + roundoff
    const positive = maxA - minB
    const negative = maxB - minA
    const overlap = Math.min(positive, negative)
    if (overlap < -roundoff) return false
    if (overlap < depth) {
      depth = overlap
      const sign =
        positive === negative
          ? axis.dot(center) < 0
            ? -1
            : 1
          : positive < negative
            ? 1
            : -1
      normal = axis.clone().multiplyScalar(sign)
    }
    return true
  }

  function separated() {
    const nearest = meshDistance(a, b, {}, tick)
    return {
      ...witnessed(
        a.id,
        b.id,
        'SEPARATED',
        nearest.distance,
        nearest.pointA,
        nearest.pointB,
        direction(nearest.pointA, nearest.pointB, center),
        0,
        'exact',
      ),
      method: 'convex-sat' as const,
      faceA: nearest.faceA,
      faceB: nearest.faceB,
    }
  }

  for (const normal of worldA.normals)
    if (!testAxis(normal, 'a')) return separated()
  for (const normal of worldB.normals)
    if (!testAxis(normal, 'b')) return separated()
  for (const edgeA of worldA.edges) {
    tick(0)
    for (const edgeB of worldB.edges) {
      const cross = edgeA.clone().cross(edgeB).normalize()
      if (!testAxis(cross)) return separated()
    }
  }

  const epsilon = tolerance(a.bounds, b.bounds)
  const state =
    depth <= roundoff
      ? 'TOUCHING'
      : aContainsB !== bContainsA
        ? 'CONTAINED'
        : 'INTERSECTING'
  const displacement = normal
    .clone()
    .multiplyScalar(state === 'TOUCHING' ? 0 : depth)
  const position = new Vector3()
    .setFromMatrixPosition(b.world)
    .add(displacement)
  const relocated = moved(b, b.world.clone().setPosition(position))
  const witness = meshDistance(a, relocated, {}, tick)
  if (witness.distance > epsilon) {
    return {...unknown(a.id, b.id, 'NUMERIC_UNCERTAINTY'), method: 'convex-sat'}
  }
  const contact =
    state === 'INTERSECTING' ? meshDistance(a, b, {}, tick) : witness
  const pointB = contact.pointB.clone()
  if (state === 'CONTAINED') pointB.sub(displacement)
  const result = witnessed(
    a.id,
    b.id,
    state,
    0,
    contact.pointA,
    pointB,
    normal,
    displacement.length(),
    'exact',
  )
  if (state === 'CONTAINED') delete result.contactPoint
  return {
    ...result,
    method: 'convex-sat',
    separationVerified: true,
    faceA: contact.faceA,
    faceB: contact.faceB,
  }
}
