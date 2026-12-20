import {globalSeparation} from './global'
import {treeFor} from '../cache'
import {backing} from '../readonly'
import {Triangle, Vector3} from 'three'
import type {Matrix4} from 'three'
import {
  cachedWorldTriangleInto,
  moved,
  worldTriangle,
  worldTriangleInto,
  worldVertexCache,
} from '../geometry'
import type {WorldVertexCache} from '../geometry'
import {meshDistance} from '../distance'
import {
  check,
  budget,
  chargeCandidates,
  scopedBudget,
  SpatialError,
} from '../types'
import type {Budget, SpatialObject} from '../types'
import {
  direction,
  tolerance,
  traverseSafely,
  unknown,
  witnessed,
} from './result'
import type {CollisionResult, CollisionState} from './result'
import {pointClassifier, surfaceMembership} from './solid'
import type {PointClassifier} from './solid'
import {meshTopology, resolveFace} from './topology'
import type {MeshTopologyData} from './topology'
import {collideConvex} from './convex'
import {triangleContact} from './triangle'

const axes = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)]
type MeshPairCache = {
  a: WorldVertexCache
  b: WorldVertexCache
  bBase: [number, number, number]
  sourceB: SpatialObject
  epsilon: number
  inverseA: Matrix4
  relative: Matrix4
  topologyA?: MeshTopologyData
  topologyB?: MeshTopologyData
  classA?: PointClassifier
  classB?: PointClassifier
  membershipA?: Uint8Array
  membershipB?: Uint8Array
}

export function extent(
  object: SpatialObject,
  axis: Vector3,
  origin: Vector3,
  tick?: (cost: number) => void,
) {
  const geometry = backing(object.geometry)
  const positions = geometry.attributes.position
  const e = object.world.elements
  const ax = e[0] * axis.x + e[1] * axis.y + e[2] * axis.z
  const ay = e[4] * axis.x + e[5] * axis.y + e[6] * axis.z
  const az = e[8] * axis.x + e[9] * axis.y + e[10] * axis.z
  const offset =
    e[12] * axis.x +
    e[13] * axis.y +
    e[14] * axis.z -
    (origin.x * axis.x + origin.y * axis.y + origin.z * axis.z)
  let min = Infinity
  let max = -Infinity
  const contiguous =
    !(positions as {isInterleavedBufferAttribute?: boolean})
      .isInterleavedBufferAttribute &&
    positions.itemSize === 3 &&
    ArrayBuffer.isView(positions.array)
  if (contiguous) {
    const values = positions.array as ArrayLike<number>
    for (let i = 0; i < positions.count; i++) {
      if ((i & 4095) === 0) tick?.(0)
      const k = i * 3
      const projection =
        values[k] * ax + values[k + 1] * ay + values[k + 2] * az + offset
      if (projection < min) min = projection
      if (projection > max) max = projection
    }
  } else {
    for (let i = 0; i < positions.count; i++) {
      if ((i & 4095) === 0) tick?.(0)
      const projection =
        positions.getX(i) * ax +
        positions.getY(i) * ay +
        positions.getZ(i) * az +
        offset
      if (projection < min) min = projection
      if (projection > max) max = projection
    }
  }
  return {min, max}
}

function cachedExtent(
  cache: WorldVertexCache,
  axis: Vector3,
  origin: Vector3,
  ox: number,
  oy: number,
  oz: number,
  tick?: (cost: number) => void,
) {
  const values = cache.values
  const count = values.length / 3
  const ax = axis.x,
    ay = axis.y,
    az = axis.z
  const offset = origin.x * ax + origin.y * ay + origin.z * az
  let min = Infinity,
    max = -Infinity
  for (let i = 0; i < count; i++) {
    if ((i & 4095) === 0) tick?.(0)
    const k = i * 3
    const projection =
      (values[k] + ox) * ax +
      (values[k + 1] + oy) * ay +
      (values[k + 2] + oz) * az -
      offset
    if (projection < min) min = projection
    if (projection > max) max = projection
  }
  return {min, max}
}

function separation(
  a: SpatialObject,
  b: SpatialObject,
  centerDirection: Vector3,
  candidates: Vector3[],
  tick: (cost: number) => void,
  cache?: MeshPairCache,
  offsetX = 0,
  offsetY = 0,
  offsetZ = 0,
) {
  const origin = a.bounds.getCenter(new Vector3())
  let depth = Infinity
  let normal = centerDirection
  const accepted: Vector3[] = []
  const unit = new Vector3()
  for (const axis of [...candidates, centerDirection, ...axes]) {
    if (axis.lengthSq() === 0) continue
    unit.copy(axis).normalize()
    let duplicate = false
    for (const prior of accepted)
      if (Math.abs(prior.dot(unit)) > 1 - 1e-12) {
        duplicate = true
        break
      }
    if (duplicate) continue
    accepted.push(unit.clone())
    const first = cache
      ? cachedExtent(cache.a, unit, origin, 0, 0, 0, tick)
      : extent(a, unit, origin, tick)
    const second = cache
      ? cachedExtent(cache.b, unit, origin, offsetX, offsetY, offsetZ, tick)
      : extent(b, unit, origin, tick)
    const positive = first.max - second.min
    const negative = second.max - first.min
    if (Math.min(positive, negative) >= depth) continue
    depth = Math.min(positive, negative)
    const sign =
      positive === negative
        ? unit.dot(centerDirection) < 0
          ? -1
          : 1
        : positive < negative
          ? 1
          : -1
    normal = unit.clone().multiplyScalar(sign)
  }
  return {depth: Math.max(0, depth), normal}
}

function intersectingAxes(a: Triangle, b: Triangle) {
  const edges = (triangle: Triangle) => [
    triangle.a.clone().sub(triangle.b),
    triangle.b.clone().sub(triangle.c),
    triangle.c.clone().sub(triangle.a),
  ]
  return [
    a.getNormal(new Vector3()),
    b.getNormal(new Vector3()),
    ...edges(a).flatMap((first) =>
      edges(b).map((second) => first.clone().cross(second)),
    ),
  ]
}

function straddlesAtContact(
  object: SpatialObject,
  point: Vector3,
  normal: Vector3,
  epsilon: number,
  tick: (cost: number) => void,
) {
  const closest = new Vector3()
  const delta = new Vector3()
  let positive = false
  let negative = false
  let crossing = false
  traverseSafely((guard) => {
    crossing = object.bvh.shapecast({
      intersectsBounds: (box) =>
        box.clone().applyMatrix4(object.world).distanceToPoint(point) <=
        epsilon,
      intersectsTriangle: (_, face) =>
        guard(() => {
          tick(1)
          const triangle = worldTriangle(object, face)
          if (
            triangle.closestPointToPoint(point, closest).distanceTo(point) >
            epsilon
          )
            return false
          for (const vertex of [triangle.a, triangle.b, triangle.c]) {
            const distance = delta.subVectors(vertex, point).dot(normal)
            positive ||= distance > epsilon
            negative ||= distance < -epsilon
          }
          return positive && negative
        }),
    })
  })
  return crossing
}

export type PairOptions = Budget & {
  refineDirection?: Vector3
  globalMinimum?: boolean
}

function refine(
  a: SpatialObject,
  b: SpatialObject,
  initial: CollisionResult,
  axis: Vector3,
  tick: ReturnType<typeof budget>,
  options: Budget,
) {
  if (
    initial.method === 'convex-sat' ||
    !initial.depth ||
    initial.state === 'TOUCHING'
  )
    return initial
  if ([a, b].some((o) => meshTopology(o, tick, options).state !== 'CLOSED'))
    return initial
  const normal = axis.clone().normalize()
  const origin = new Vector3().setFromMatrixPosition(b.world)
  const probe = (d: number) => {
    chargeCandidates(options, 1)
    const world = b.world
      .clone()
      .setPosition(origin.clone().addScaledVector(normal, d))
    return measureMeshPair(a, moved(b, world), tick, options).state
  }
  const epsilon = tolerance(a.bounds, b.bounds)
  let low = 0,
    high = initial.depth
  // A concavity can have several disjoint free intervals. Only retain a tested upper endpoint.
  let verified = false
  for (let i = 0; i < 30 && high - low > epsilon; i++) {
    const mid = (low + high) / 2
    const state = probe(mid)
    if (state === 'UNKNOWN') break
    if (state === 'SEPARATED' || state === 'TOUCHING') {
      high = mid
      verified = true
    } else low = mid
  }
  if (!verified) return initial
  return {
    ...initial,
    normal,
    depth: high,
    separationVector: normal.clone().multiplyScalar(high),
    separationVerified: true,
    precision: 'conservative' as const,
  }
}

export function collideMeshes(
  a: SpatialObject,
  b: SpatialObject,
  options: PairOptions = {},
): CollisionResult {
  try {
    check(
      !(options.globalMinimum && options.refineDirection),
      'INVALID_INPUT',
      '全局与定向求解不能同时选择',
    )
    const direction = options.refineDirection
    if (direction)
      check(
        Number.isFinite(direction.lengthSq()) && direction.lengthSq() > 0,
        'INVALID_INPUT',
        '分离方向无效',
      )
    const context = scopedBudget(options)
    chargeCandidates(context, 1)
    const tick = budget(context)
    const result = collideMeshPair(a, b, tick, context)
    if (options.globalMinimum) {
      let cache: MeshPairCache | undefined
      return globalSeparation(a, b, result, context, tick, (other, verify) => {
        if (!cache)
          tick(
            0,
            25 *
              (backing(a.geometry).attributes.position.count +
                backing(b.geometry).attributes.position.count),
          )
        cache ??= {
          a: worldVertexCache(a),
          b: worldVertexCache(b),
          bBase: [
            b.world.elements[12],
            b.world.elements[13],
            b.world.elements[14],
          ],
          sourceB: b,
          epsilon: tolerance(a.bounds, b.bounds),
          inverseA: a.world.clone().invert(),
          relative: a.world.clone(),
        }
        return measureMeshPair(a, other, tick, context, !verify, cache)
      })
    }
    return direction ? refine(a, b, result, direction, tick, context) : result
  } catch (error) {
    if (error instanceof SpatialError && error.code === 'BUDGET_EXCEEDED') {
      return unknown(a.id, b.id, 'BUDGET_EXCEEDED')
    }
    throw error
  }
}

export function collideMeshPair(
  a: SpatialObject,
  b: SpatialObject,
  tick: ReturnType<typeof budget>,
  options?: Budget,
): CollisionResult {
  try {
    tick(0)
    const result = measureMeshPair(a, b, tick, options)
    return {method: 'mesh-bvh', ...result}
  } catch (error) {
    if (error instanceof SpatialError && error.code === 'BUDGET_EXCEEDED') {
      return unknown(a.id, b.id, 'BUDGET_EXCEEDED')
    }
    if (error instanceof SpatialError && error.code === 'INVALID_GEOMETRY') {
      return unknown(a.id, b.id, 'DEGENERATE_MESH')
    }
    throw error
  }
}

function measureMeshPair(
  a: SpatialObject,
  b: SpatialObject,
  tick: ReturnType<typeof budget>,
  options?: Budget,
  probeOnly = false,
  worldCache?: MeshPairCache,
): CollisionResult {
  const epsilon = worldCache?.epsilon ?? tolerance(a.bounds, b.bounds)
  const centerDirection = direction(
    a.bounds.getCenter(new Vector3()),
    b.bounds.getCenter(new Vector3()),
  )
  const overlappingBounds = a.bounds.intersectsBox(b.bounds)
  let topologyA: MeshTopologyData | undefined
  let topologyB: MeshTopologyData | undefined
  if (worldCache) {
    worldCache.topologyA ??= meshTopology(a, tick, options)
    worldCache.topologyB ??= meshTopology(worldCache.sourceB, tick, options)
    topologyA = worldCache.topologyA
    topologyB = worldCache.topologyB
  } else if (overlappingBounds) {
    topologyA = meshTopology(a, tick, options)
    topologyB = meshTopology(b, tick, options)
  }
  const invalid = overlappingBounds
    ? [topologyA, topologyB].find(
        (topology) => topology?.reason && topology.state !== 'OPEN',
      )?.reason
    : undefined
  if (
    !worldCache &&
    topologyA?.state === 'CLOSED' &&
    topologyB?.state === 'CLOSED'
  ) {
    const convex = collideConvex(a, b, topologyA, topologyB, tick)
    if (convex) return convex
  }
  const closedA = topologyA?.state === 'CLOSED'
  const closedB = topologyB?.state === 'CLOSED'
  if (probeOnly && worldCache && closedA && closedB && !overlappingBounds)
    return {
      a: a.id,
      b: b.id,
      state: 'SEPARATED',
      distance: Number.POSITIVE_INFINITY,
      precision: 'conservative',
    }
  const offsetX = worldCache ? b.world.elements[12] - worldCache.bBase[0] : 0
  const offsetY = worldCache ? b.world.elements[13] - worldCache.bBase[1] : 0
  const offsetZ = worldCache ? b.world.elements[14] - worldCache.bBase[2] : 0
  let classA: PointClassifier | undefined
  let classB: PointClassifier | undefined
  if (overlappingBounds) {
    if (worldCache) {
      worldCache.classA ??= pointClassifier(a, epsilon, tick, options)
      worldCache.classB ??= pointClassifier(
        worldCache.sourceB,
        epsilon,
        tick,
        options,
      )
      classA = worldCache.classA
      classB = worldCache.classB
      classB.translate(offsetX, offsetY, offsetZ)
    } else {
      classA = pointClassifier(a, epsilon, tick)
      classB = pointClassifier(b, epsilon, tick)
    }
  }
  let contact: Vector3 | undefined
  let exactContact = false
  let contactA: Triangle | undefined
  let contactB: Triangle | undefined
  let faceA: number | undefined
  let faceB: number | undefined
  let crossing = false
  let commonInterior = false
  const scratchA = new Triangle()
  const scratchB = new Triangle()

  if (overlappingBounds) {
    const inA = worldCache
      ? worldCache.relative.multiplyMatrices(worldCache.inverseA, b.world)
      : a.world.clone().invert().multiply(b.world)
    const treeA = treeFor(a.geometry, tick)
    const treeB = treeFor(b.geometry, tick)
    traverseSafely((guard) =>
      treeA.bvhcast(treeB, inA, {
        intersectsTriangles: (_first, _second, i, j) =>
          guard(() => {
            tick(1)
            const indexA = resolveFace(a, i, treeA)
            const indexB = resolveFace(b, j, treeB)
            const triangleA = worldCache
              ? cachedWorldTriangleInto(indexA, scratchA, worldCache.a)
              : worldTriangleInto(a, indexA, scratchA)
            const triangleB = worldCache
              ? cachedWorldTriangleInto(
                  indexB,
                  scratchB,
                  worldCache.b,
                  offsetX,
                  offsetY,
                  offsetZ,
                )
              : worldTriangleInto(b, indexB, scratchB)
            const hit = triangleContact(triangleA, triangleB, epsilon)
            if (!hit) return false
            crossing =
              hit.crossing ||
              (hit.transverseSegment &&
                (!closedA || !closedB) &&
                straddlesAtContact(
                  a,
                  hit.point,
                  triangleB.getNormal(new Vector3()),
                  epsilon,
                  tick,
                ) &&
                straddlesAtContact(
                  b,
                  hit.point,
                  triangleA.getNormal(new Vector3()),
                  epsilon,
                  tick,
                ))
            if (!contact || crossing || hit.coplanarArea) {
              if (probeOnly) {
                contact = hit.point
                exactContact = !hit.coplanarArea
              } else {
                const exact = triangleContact(triangleA, triangleB, 0)
                if (exact || !exactContact || crossing) {
                  contact = exact?.point ?? hit.point
                  exactContact = exact !== undefined
                  contactA = triangleA.clone()
                  contactB = triangleB.clone()
                  faceA = indexA
                  faceB = indexB
                }
              }
            }
            if (hit.coplanarArea && closedA && closedB && !commonInterior) {
              const normal = triangleA.getNormal(new Vector3())
              for (const sign of [-1, 1]) {
                const probe = hit.point
                  .clone()
                  .addScaledVector(normal, sign * epsilon * 32)
                commonInterior ||=
                  classA?.(probe) === 'inside' && classB?.(probe) === 'inside'
              }
            }
            return crossing
          }),
      }),
    )
  }

  let state: CollisionState
  let nearest: ReturnType<typeof meshDistance> | undefined
  if (crossing) {
    state = 'INTERSECTING'
  } else {
    const membershipA = worldCache
      ? (worldCache.membershipA ??= new Uint8Array(
          backing(a.geometry).attributes.position.count,
        ))
      : undefined
    const membershipB = worldCache
      ? (worldCache.membershipB ??= new Uint8Array(
          backing(b.geometry).attributes.position.count,
        ))
      : undefined
    const inA =
      classA && closedA
        ? surfaceMembership(
            b,
            classA,
            tick,
            topologyB?.shellCount === 1,
            membershipB,
          )
        : undefined
    const inB =
      classB && closedB
        ? surfaceMembership(
            a,
            classB,
            tick,
            topologyA?.shellCount === 1,
            membershipA,
          )
        : undefined
    if ((inA?.inside && inA.outside) || (inB?.inside && inB.outside)) {
      state = 'INTERSECTING'
    } else if (inA?.inside || inB?.inside) {
      state = invalid ? 'INTERSECTING' : 'CONTAINED'
    } else if (commonInterior) {
      state = 'INTERSECTING'
    } else if (contact) {
      state = 'TOUCHING'
    } else {
      if (probeOnly && closedA && closedB)
        return {
          a: a.id,
          b: b.id,
          state: 'SEPARATED',
          distance: Number.POSITIVE_INFINITY,
          precision: 'conservative',
        }
      nearest = meshDistance(a, b, {}, tick)
      if (!Number.isFinite(nearest.distance))
        return unknown(a.id, b.id, 'DEGENERATE_MESH')
      if (nearest.distance === 0) {
        state = 'TOUCHING'
      } else if (overlappingBounds && (!closedA || !closedB)) {
        return {
          ...unknown(a.id, b.id, invalid ?? 'OPEN_MESH', nearest.distance),
          pointA: nearest.pointA,
          pointB: nearest.pointB,
          faceA: nearest.faceA,
          faceB: nearest.faceB,
        }
      } else {
        if (probeOnly)
          return {
            a: a.id,
            b: b.id,
            state: 'SEPARATED',
            distance: nearest.distance,
            precision: 'conservative',
          }
        return {
          ...witnessed(
            a.id,
            b.id,
            'SEPARATED',
            nearest.distance,
            nearest.pointA,
            nearest.pointB,
            direction(nearest.pointA, nearest.pointB, centerDirection),
            0,
            'exact',
          ),
          faceA: nearest.faceA,
          faceB: nearest.faceB,
        }
      }
    }
  }

  if (probeOnly) {
    return {
      a: a.id,
      b: b.id,
      state,
      distance: 0,
      precision: 'conservative',
    }
  }

  const axes = contactA && contactB ? intersectingAxes(contactA, contactB) : []
  tick(0)
  const {depth, normal} = separation(
    a,
    b,
    centerDirection,
    axes,
    tick,
    worldCache,
    offsetX,
    offsetY,
    offsetZ,
  )
  if (invalid && state === 'TOUCHING' && depth > epsilon) {
    return unknown(a.id, b.id, invalid, 0)
  }
  if (!contact) nearest ??= meshDistance(a, b, {}, tick)
  const pointA =
    contact && contactA
      ? contactA.closestPointToPoint(contact, new Vector3())
      : nearest?.pointA
  const pointB =
    contact && contactB
      ? contactB.closestPointToPoint(contact, new Vector3())
      : nearest?.pointB
  if (!pointA || !pointB) return unknown(a.id, b.id, 'DEGENERATE_MESH')
  const result = witnessed(
    a.id,
    b.id,
    state,
    state === 'TOUCHING' && contact && !exactContact
      ? pointA.distanceTo(pointB)
      : 0,
    pointA,
    pointB,
    normal,
    state === 'TOUCHING' ? 0 : depth,
    state === 'TOUCHING' && (!contact || exactContact)
      ? 'exact'
      : 'conservative',
  )
  if (state === 'CONTAINED' && !contact) delete result.contactPoint
  return {
    ...result,
    faceA: faceA ?? nearest?.faceA,
    faceB: faceB ?? nearest?.faceB,
  }
}
