import type {Quaternion} from 'three'
import {Box3, BoxGeometry, Line3, Mesh, Vector3} from 'three'
import {ExtendedTriangle} from 'three-mesh-bvh'
import {vector, worldTriangle} from '../geometry'
import {createSpatialSnapshot} from '../snapshot'
import {
  budget,
  chargeCandidates,
  check,
  scopedBudget,
  SpatialError,
} from '../types'
import type {Budget, SpatialObject} from '../types'
import {collideMeshPair, collideMeshes, extent} from './mesh'
import {direction, reverse, tolerance, unknown, witnessed} from './result'
import type {CollisionResult, CollisionState} from './result'
import {pointClassifier, triangleCount} from './solid'
import {meshTopology} from './topology'

type Sphere = {type: 'sphere'; id: string; center: Vector3; radius: number}
type Capsule = {
  type: 'capsule'
  id: string
  start: Vector3
  end: Vector3
  radius: number
}
type AxisAlignedBox = {type: 'aabb'; id: string; min: Vector3; max: Vector3}
type OrientedBox = {
  type: 'obb'
  id: string
  center: Vector3
  halfSize: Vector3
  rotation: Quaternion
}

export type CollisionPrimitive = Sphere | Capsule | AxisAlignedBox | OrientedBox

type Radial = {id: string; segment: Line3; radius: number; bounds: Box3}

function radial(primitive: Sphere | Capsule): Radial {
  const start = vector(
    primitive.type === 'sphere' ? primitive.center : primitive.start,
  )
  const end = vector(
    primitive.type === 'sphere' ? primitive.center : primitive.end,
  )
  const radius = primitive.radius
  check(Number.isFinite(radius) && radius > 0, 'INVALID_INPUT', '半径须为正数')
  return {
    id: primitive.id,
    segment: new Line3(start, end),
    radius,
    bounds: new Box3().setFromPoints([start, end]).expandByScalar(radius),
  }
}

function boxMesh(primitive: AxisAlignedBox | OrientedBox): SpatialObject {
  const mesh = new Mesh(new BoxGeometry())
  mesh.userData.spatialId = primitive.id
  if (primitive.type === 'aabb') {
    mesh.scale.copy(vector(primitive.max)).sub(vector(primitive.min))
    mesh.position.copy(primitive.min).lerp(primitive.max, 0.5)
  } else {
    mesh.scale.copy(vector(primitive.halfSize)).multiplyScalar(2)
    mesh.position.copy(vector(primitive.center))
    const rotation = primitive.rotation
    check(
      Number.isFinite(rotation.lengthSq()) && rotation.lengthSq() > 0,
      'INVALID_INPUT',
      '旋转四元数无效',
    )
    mesh.quaternion.copy(rotation).normalize()
  }
  check(
    mesh.scale.toArray().every((side) => Number.isFinite(side) && side > 0),
    'INVALID_INPUT',
    '盒体边长须为正数',
  )
  return createSpatialSnapshot(mesh).objects[0]
}

function asShape(primitive: CollisionPrimitive) {
  return primitive.type === 'sphere' || primitive.type === 'capsule'
    ? radial(primitive)
    : boxMesh(primitive)
}

function segmentPoints(a: Line3, b: Line3) {
  const axisA = a.delta(new Vector3())
  const axisB = b.delta(new Vector3())
  const relative = a.start.clone().sub(b.start)
  const aa = axisA.lengthSq()
  const bb = axisB.lengthSq()
  const ab = axisA.dot(axisB)
  const ar = axisA.dot(relative)
  const br = axisB.dot(relative)
  const cross = axisA.clone().cross(axisB)
  const determinant = cross.lengthSq()
  const clamp = (t: number) => Math.min(1, Math.max(0, t))
  let ta =
    determinant > 0
      ? clamp(axisB.clone().cross(relative).dot(cross) / determinant)
      : 0
  const tb = bb > 0 ? clamp((ab * ta + br) / bb) : 0
  if (aa > 0) ta = clamp((ab * tb - ar) / aa)
  return {
    pointA: a.at(ta, new Vector3()),
    pointB: b.at(tb, new Vector3()),
    axisA,
    axisB,
  }
}

function endpointDistance(from: Line3, to: Line3) {
  const point = new Vector3()
  return Math.max(
    ...[from.start, from.end].map((end) =>
      to.closestPointToPoint(end, true, point).distanceTo(end),
    ),
  )
}

function perpendicular(axisA: Vector3, axisB: Vector3) {
  const cross = axisA.clone().cross(axisB)
  if (cross.lengthSq()) return cross.normalize()
  const axis = axisA.lengthSq() > 0 ? axisA : axisB
  if (axis.lengthSq() === 0) return new Vector3(1, 0, 0)
  const helper =
    Math.abs(axis.x) < 0.5 * axis.length()
      ? new Vector3(1, 0, 0)
      : new Vector3(0, 1, 0)
  return helper.cross(axis).normalize()
}

function collideRadial(a: Radial, b: Radial): CollisionResult {
  const epsilon = tolerance(a.bounds, b.bounds)
  const {pointA, pointB, axisA, axisB} = segmentPoints(a.segment, b.segment)
  const distance = pointA.distanceTo(pointB) - a.radius - b.radius
  const normal = direction(pointA, pointB, perpendicular(axisA, axisB))
  pointA.addScaledVector(normal, a.radius)
  pointB.addScaledVector(normal, -b.radius)
  let state: Exclude<CollisionState, 'UNKNOWN'>
  if (distance > epsilon) {
    state = 'SEPARATED'
  } else if (distance >= -epsilon) {
    state = 'TOUCHING'
  } else {
    const bInA =
      endpointDistance(b.segment, a.segment) + b.radius <= a.radius + epsilon
    const aInB =
      endpointDistance(a.segment, b.segment) + a.radius <= b.radius + epsilon
    state = bInA !== aInB ? 'CONTAINED' : 'INTERSECTING'
  }
  const result = witnessed(
    a.id,
    b.id,
    state,
    state === 'SEPARATED' ? distance : 0,
    pointA,
    pointB,
    normal,
    distance < -epsilon ? -distance : 0,
    'exact',
  )
  if (state === 'CONTAINED') delete result.contactPoint
  return {...result, method: 'analytic'}
}

function closestSegmentTriangle(
  segment: Line3,
  triangle: ExtendedTriangle,
  pointOnTriangle: Vector3,
  pointOnSegment: Vector3,
) {
  const normal = triangle.getNormal(new Vector3())
  const start = segment.start.clone().sub(triangle.a).dot(normal)
  const end = segment.end.clone().sub(triangle.a).dot(normal)
  if ((start < 0 && end > 0) || (start > 0 && end < 0)) {
    segment.at(start / (start - end), pointOnSegment)
    if (triangle.containsPoint(pointOnSegment)) {
      pointOnTriangle.copy(pointOnSegment)
      return 0
    }
  }
  return triangle.closestPointToSegment(
    segment,
    pointOnTriangle,
    pointOnSegment,
  )
}

function collideRadialMesh(
  a: Radial,
  b: SpatialObject,
  tick: ReturnType<typeof budget>,
  options: Budget,
): CollisionResult {
  const overlappingBounds = a.bounds.intersectsBox(b.bounds)
  const topology = overlappingBounds
    ? meshTopology(b, tick, options)
    : undefined
  const invalid = topology?.state !== 'OPEN' ? topology?.reason : undefined
  const epsilon = tolerance(a.bounds, b.bounds)
  const triangle = new ExtendedTriangle()
  const pointOnSegment = new Vector3()
  const pointOnMesh = new Vector3()
  const candidateMesh = new Vector3()
  const candidateSegment = new Vector3()
  const triangleNormal = new Vector3()
  let nearest = Infinity
  let faceB = -1
  let allInside = true
  for (let face = 0; face < triangleCount(b.geometry); face++) {
    tick(1)
    const world = worldTriangle(b, face)
    triangle.copy(world)
    const distance = closestSegmentTriangle(
      a.segment,
      triangle,
      candidateMesh,
      candidateSegment,
    )
    if (distance < nearest) {
      nearest = distance
      faceB = face
      pointOnSegment.copy(candidateSegment)
      pointOnMesh.copy(candidateMesh)
      triangle.getNormal(triangleNormal)
    }
    if (allInside) {
      allInside = [world.a, world.b, world.c].every(
        (point) =>
          a.segment
            .closestPointToPoint(point, true, candidateSegment)
            .distanceTo(point) <=
          a.radius + epsilon,
      )
    }
  }
  if (!Number.isFinite(nearest)) return unknown(a.id, b.id, 'DEGENERATE_MESH')

  const membership = overlappingBounds
    ? pointClassifier(
        b,
        epsilon,
        tick,
        options,
      )(a.segment.getCenter(new Vector3()))
    : 'outside'
  const gap = nearest - a.radius
  let state: Exclude<CollisionState, 'UNKNOWN'>
  if (invalid && gap < -epsilon) {
    state = 'INTERSECTING'
  } else if (invalid && gap > epsilon) {
    return {...unknown(a.id, b.id, invalid, gap), method: 'primitive-mesh'}
  } else if (allInside || (membership === 'inside' && gap >= -epsilon)) {
    state = 'CONTAINED'
  } else if (gap < -epsilon) {
    state = 'INTERSECTING'
  } else if (gap <= epsilon) {
    state = 'TOUCHING'
  } else if (membership === 'unknown') {
    return unknown(a.id, b.id, 'OPEN_MESH', gap)
  } else {
    state = 'SEPARATED'
  }

  const normal = direction(
    pointOnSegment,
    pointOnMesh,
    direction(
      a.segment.getCenter(new Vector3()),
      b.bounds.getCenter(new Vector3()),
      triangleNormal.lengthSq() > 0 ? triangleNormal : undefined,
    ),
  )
  const pointOnPrimitive = pointOnSegment
    .clone()
    .addScaledVector(normal, a.radius)
  const penetrating = state === 'CONTAINED' || state === 'INTERSECTING'
  let depth = 0
  if (penetrating || (invalid && state === 'TOUCHING')) {
    const range = extent(b, normal, a.segment.start, tick)
    const end = a.segment.delta(new Vector3()).dot(normal)
    const positive = Math.max(0, end) + a.radius - range.min
    const negative = range.max - Math.min(0, end) + a.radius
    depth = Math.min(positive, negative)
    if (negative < positive) normal.negate()
    if (invalid && state === 'TOUCHING' && depth > epsilon) {
      return {
        ...unknown(a.id, b.id, invalid, Math.max(0, gap)),
        method: 'primitive-mesh',
      }
    }
  }
  const result = witnessed(
    a.id,
    b.id,
    state,
    state === 'SEPARATED' ? gap : 0,
    pointOnPrimitive,
    pointOnMesh,
    normal,
    penetrating ? depth : 0,
    penetrating ? 'conservative' : 'exact',
  )
  if (state === 'CONTAINED') delete result.contactPoint
  return {...result, method: 'primitive-mesh', faceB}
}

function runPrimitive(
  a: CollisionPrimitive | SpatialObject,
  b: CollisionPrimitive | SpatialObject,
  options: Budget,
  measure: (
    tick: ReturnType<typeof budget>,
    context: Budget,
  ) => CollisionResult,
) {
  try {
    const context = scopedBudget(options)
    chargeCandidates(context, 1)
    return measure(budget(context), context)
  } catch (error) {
    if (error instanceof SpatialError && error.code === 'BUDGET_EXCEEDED') {
      return unknown(a.id, b.id, 'BUDGET_EXCEEDED')
    }
    throw error
  }
}

export function collidePrimitiveMesh(
  a: CollisionPrimitive,
  b: SpatialObject,
  options: Budget = {},
): CollisionResult {
  return runPrimitive(a, b, options, (tick, context) => {
    const shape = asShape(a)
    return 'segment' in shape
      ? collideRadialMesh(shape, b, tick, context)
      : collideMeshPair(shape, b, tick, context)
  })
}

export function collidePrimitives(
  a: CollisionPrimitive,
  b: CollisionPrimitive,
  options: Budget = {},
): CollisionResult {
  return runPrimitive(a, b, options, (tick, context) => {
    const first = asShape(a)
    const second = asShape(b)
    if ('segment' in first) {
      return 'segment' in second
        ? collideRadial(first, second)
        : collideRadialMesh(first, second, tick, context)
    }
    return 'segment' in second
      ? reverse(collideRadialMesh(second, first, tick, context))
      : collideMeshPair(first, second, tick, context)
  })
}

export function collide(
  a: CollisionPrimitive | SpatialObject,
  b: CollisionPrimitive | SpatialObject,
  options: Budget = {},
): CollisionResult {
  if ('bvh' in a) {
    return 'bvh' in b
      ? collideMeshes(a, b, options)
      : reverse(collidePrimitiveMesh(b, a, options))
  }
  return 'bvh' in b
    ? collidePrimitiveMesh(a, b, options)
    : collidePrimitives(a, b, options)
}
