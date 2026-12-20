import {Box3, Matrix4, Ray, Vector3} from 'three'
import type {Budget, SpatialIndex, SpatialObject} from '../types'
import {budget, chargeBytes, scopedBudget, SpatialError} from '../types'
import {createSpatialQuery} from '../query'
import {nodeOwnsGeometry} from './subject'
import {
  contactPoints,
  epsilon,
  exactBounds,
  hasStableContact,
  projectedOverlap,
  trianglesInBox,
  vertices,
} from './contact'
import {checkedPoint, nonnegative, unit} from './transforms'

export interface SurfaceFilter extends Budget {
  supportId?: string
  include?: readonly string[]
  exclude?: readonly string[]
  maxDistance?: number
  visibleOnly?: boolean
}

export interface SurfaceHit {
  objectId: string
  point: Vector3
  normal: Vector3
  distance: number
  faceIndex: number
}

export interface GroundOptions extends SurfaceFilter {
  minUp?: number
}

export interface ClosestSurfaceOptions extends SurfaceFilter {
  direction?: Vector3
}

export const up = new Vector3(0, 1, 0)

export function supports(
  index: SpatialIndex,
  options: SurfaceFilter,
  moving: ReadonlySet<string> = new Set(),
): SpatialObject[] {
  const tick = budget(options)
  const supportId = options.supportId
  if (supportId !== undefined && !nodeOwnsGeometry(index, supportId)) {
    throw new SpatialError('OBJECT_NOT_FOUND', supportId, supportId)
  }
  const contains = (
    list: readonly string[] | undefined,
    object: SpatialObject,
  ) => list?.some((id) => id === object.id || object.ancestors.includes(id))
  return index.objects.filter((object) => {
    tick(0)
    return (
      (options.visibleOnly === false || object.visible) &&
      !moving.has(object.id) &&
      !contains(options.exclude, object) &&
      (!options.include || contains(options.include, object)) &&
      (supportId === undefined ||
        supportId === object.id ||
        object.ancestors.includes(supportId))
    )
  })
}

export function upThreshold(
  value: number | undefined,
  fallback: number,
): number {
  if (value === undefined) return fallback
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new SpatialError('INVALID_INPUT', '法向分量阈值须在零到一之间')
  }
  return value
}

export function rayHits(
  index: SpatialIndex,
  origin: Vector3,
  direction: Vector3,
  options: SurfaceFilter,
  candidates: SpatialObject[],
): SurfaceHit[] {
  return createSpatialQuery(index)
    .raycastAll(new Ray(checkedPoint(origin), unit(direction)), {
      ...options,
      include: candidates.map(({id}) => id),
      exclude: undefined,
      maxDistance: options.maxDistance,
      visibleOnly: options.visibleOnly,
    })
    .map((hit) => ({
      ...hit,
      normal: hit.normal.multiplyScalar(
        Math.sign(index.get(hit.objectId).world.determinant()),
      ),
    }))
}

export function findGround(
  index: SpatialIndex,
  point: Vector3,
  options: GroundOptions,
): SurfaceHit | undefined {
  options = scopedBudget(options)
  const minUp = upThreshold(options.minUp, epsilon)
  return rayHits(
    index,
    point,
    new Vector3(0, -1, 0),
    options,
    supports(index, options),
  ).find(({normal}) => normal.y >= minUp && normal.y > epsilon)
}

export type FeatureKind = 'surface' | 'vertex' | 'edge' | 'face'

export function closestSurface(
  index: SpatialIndex,
  kind: FeatureKind,
  origin: Vector3,
  options: ClosestSurfaceOptions,
  candidates: SpatialObject[],
  accept: (normal: Vector3) => boolean,
): SurfaceHit | undefined {
  const tick = budget(options)
  tick(0)
  const maxDistance = nonnegative(options.maxDistance, Infinity)
  checkedPoint(origin)
  const rayHit =
    options.direction === undefined
      ? undefined
      : rayHits(index, origin, options.direction, options, candidates).find(
          ({normal}) => accept(normal),
        )
  if (options.direction && (!rayHit || kind === 'surface' || kind === 'face'))
    return rayHit

  const sample = rayHit?.point ?? origin
  let closest: SurfaceHit | undefined
  let lowestDistance = maxDistance
  const edgePoint = new Vector3()
  const edge = new Vector3()
  for (const object of candidates) {
    tick(0)
    if (
      rayHit
        ? rayHit.objectId !== object.id
        : object.bounds.distanceToPoint(sample) > lowestDistance
    )
      continue
    trianglesInBox(
      object,
      new Matrix4(),
      (box) => box.distanceToPoint(sample) <= lowestDistance,
      (triangle, faceIndex) => {
        const normal = triangle
          .getNormal(new Vector3())
          .multiplyScalar(Math.sign(object.world.determinant()))
        if (!accept(normal)) return

        const corners = vertices(triangle)
        const points = kind === 'vertex' ? [...corners] : []
        if (kind === 'edge') {
          for (const [i, a] of corners.entries()) {
            const b = corners[(i + 1) % 3]
            edge.subVectors(b, a)
            if (edge.lengthSq() <= epsilon ** 2) continue
            const fraction =
              edgePoint.subVectors(sample, a).dot(edge) / edge.lengthSq()
            points.push(a.clone().lerp(b, Math.max(0, Math.min(1, fraction))))
          }
        }
        if (kind === 'surface' || kind === 'face') {
          points.push(triangle.closestPointToPoint(sample, new Vector3()))
        }
        for (const point of points) {
          const distance = origin.distanceTo(point)
          const sampleDistance = sample.distanceTo(point)
          if (
            distance > maxDistance ||
            sampleDistance > lowestDistance ||
            (closest && sampleDistance === lowestDistance)
          )
            continue
          lowestDistance = sampleDistance
          closest = {objectId: object.id, point, normal, distance, faceIndex}
        }
      },
      tick,
    )
  }
  return closest
}

export interface Contact {
  hit: SurfaceHit
  delta: number
  supportIds: string[]
  stable: boolean
}

interface ContactSettings {
  frame: Matrix4
  minimumY: number
  maxDistance: number
  allowLift: boolean
  offset: number
  centerOfMass: Vector3 | undefined
  twoSided: boolean
  supportPoint?: Vector3
}

export function findContact(
  parts: readonly SpatialObject[],
  candidates: SpatialObject[],
  settings: ContactSettings,
  tick: (cost: number) => void,
  options: Budget,
): Contact | undefined {
  const {
    frame,
    minimumY,
    maxDistance,
    allowLift,
    centerOfMass,
    twoSided,
    supportPoint,
    offset,
  } = settings
  tick(0)
  const sourceBounds = exactBounds(parts, frame, tick)
  const partBounds = parts.map((part) => ({
    part,
    bounds: part.bounds.clone().applyMatrix4(frame),
  }))
  const center =
    centerOfMass?.clone().applyMatrix4(frame) ??
    sourceBounds.getCenter(new Vector3())
  const inverse = frame.clone().invert()
  const supportHeight = supportPoint?.clone().applyMatrix4(frame).y
  let delta = -Infinity
  let bestRank = Infinity
  let hit: SurfaceHit | undefined
  let points: Vector3[] = []
  const supportIds = new Set<string>()
  for (const support of candidates) {
    tick(0)
    if (
      !projectedOverlap(
        sourceBounds,
        support.bounds.clone().applyMatrix4(frame),
      )
    )
      continue
    trianglesInBox(
      support,
      frame,
      (box) => projectedOverlap(sourceBounds, box),
      (surface, faceIndex) => {
        const normal = surface
          .getNormal(new Vector3())
          .multiplyScalar(Math.sign(support.world.determinant()))
        if (twoSided && normal.y < 0) normal.negate()
        if (normal.y + epsilon < minimumY || normal.y <= epsilon) return
        if (
          supportHeight !== undefined &&
          vertices(surface).some(
            (point) =>
              Math.abs(point.y - supportHeight) >
              Math.max(epsilon, Math.abs(supportHeight) * Number.EPSILON * 32),
          )
        )
          return
        const bounds = new Box3().setFromPoints([...vertices(surface)])
        let faceDelta = -Infinity
        let facePoints: Vector3[] = []
        for (const entry of partBounds) {
          tick(0)
          if (!projectedOverlap(bounds, entry.bounds)) continue
          const part = entry.part
          trianglesInBox(
            part,
            frame,
            (box) => projectedOverlap(bounds, box),
            (triangle) => {
              const triangleBounds = new Box3().setFromPoints([
                ...vertices(triangle),
              ])
              if (!projectedOverlap(bounds, triangleBounds)) return
              contactPoints(
                triangle,
                surface,
                normal,
                (point, sourceHeight) => {
                  const shift = point.y - sourceHeight
                  if (shift < faceDelta - epsilon) return
                  if (shift > faceDelta + epsilon) facePoints = []
                  faceDelta = Math.max(faceDelta, shift)
                  chargeBytes(options, 64)
                  facePoints.push(point)
                },
              )
            },
            tick,
          )
        }
        if (
          !facePoints.length ||
          Math.abs(faceDelta + offset) > maxDistance ||
          (!allowLift && faceDelta > epsilon)
        )
          return
        const rank = allowLift ? Math.abs(faceDelta) : -faceDelta
        if (rank > bestRank + epsilon) return
        if (Math.abs(faceDelta - delta) > epsilon) {
          if (rank >= bestRank - epsilon && faceDelta > delta) return
          bestRank = rank
          delta = faceDelta
          points = []
          supportIds.clear()
          hit = {
            objectId: support.id,
            point: facePoints[0].clone().applyMatrix4(inverse),
            normal: normal.clone().transformDirection(inverse),
            distance: Math.abs(faceDelta + offset),
            faceIndex,
          }
        }
        bestRank = Math.min(bestRank, rank)
        delta = Math.max(delta, faceDelta)
        supportIds.add(support.id)
        for (const point of facePoints) points.push(point)
      },
      tick,
    )
  }
  return (
    hit && {
      hit,
      delta,
      supportIds: [...supportIds],
      stable: hasStableContact(points, center),
    }
  )
}
