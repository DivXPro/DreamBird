import type {Box3} from 'three'
import {Vector3} from 'three'

export type CollisionState =
  | 'SEPARATED'
  | 'TOUCHING'
  | 'INTERSECTING'
  | 'CONTAINED'
  | 'UNKNOWN'

export type CollisionReason =
  | 'OPEN_MESH'
  | 'DEGENERATE_MESH'
  | 'NON_MANIFOLD_MESH'
  | 'SELF_INTERSECTING_MESH'
  | 'NUMERIC_UNCERTAINTY'
  | 'BUDGET_EXCEEDED'

export interface CollisionResult {
  a: string
  b: string
  memberA?: string
  memberB?: string
  state: CollisionState
  distance: number
  pointA?: Vector3
  pointB?: Vector3
  contactPoint?: Vector3
  normal?: Vector3
  depth?: number
  separationVector?: Vector3
  precision: 'exact' | 'conservative' | 'unknown'
  reason?: CollisionReason
  method?:
    | 'mesh-bvh'
    | 'analytic'
    | 'primitive-mesh'
    | 'convex-sat'
    | 'mesh-global'
  separationVerified?: boolean
  faceA?: number
  faceB?: number
}

export function tolerance(a: Box3, b: Box3): number {
  const lengths = [
    ...a.getSize(new Vector3()).toArray(),
    ...b.getSize(new Vector3()).toArray(),
  ].filter((length) => length > 0)
  const size = lengths.length ? Math.min(...lengths) : 0
  const magnitude = Math.max(
    ...a.min.toArray().map(Math.abs),
    ...a.max.toArray().map(Math.abs),
    ...b.min.toArray().map(Math.abs),
    ...b.max.toArray().map(Math.abs),
  )
  return Math.max(
    size * 1e-9,
    magnitude * Number.EPSILON * 16,
    Number.MIN_VALUE,
  )
}

export function unknown(
  a: string,
  b: string,
  reason: CollisionReason,
  distance = NaN,
): CollisionResult {
  return {a, b, state: 'UNKNOWN', distance, precision: 'unknown', reason}
}

export function witnessed(
  a: string,
  b: string,
  state: Exclude<CollisionState, 'UNKNOWN'>,
  distance: number,
  pointA: Vector3,
  pointB: Vector3,
  normal: Vector3,
  depth: number,
  precision: CollisionResult['precision'],
): CollisionResult {
  return {
    a,
    b,
    state,
    distance,
    pointA,
    pointB,
    contactPoint:
      state === 'SEPARATED' ? undefined : pointA.clone().lerp(pointB, 0.5),
    normal,
    depth,
    separationVector: normal.clone().multiplyScalar(depth),
    precision,
  }
}

export function direction(from: Vector3, to: Vector3, fallback?: Vector3) {
  const normal = to.clone().sub(from)
  if (normal.lengthSq() > 0) return normal.normalize()
  return fallback?.clone().normalize() ?? new Vector3(1, 0, 0)
}

export function reverse(result: CollisionResult): CollisionResult {
  return {
    ...result,
    a: result.b,
    b: result.a,
    pointA: result.pointB,
    faceA: result.faceB,
    faceB: result.faceA,
    pointB: result.pointA,
    normal: result.normal?.clone().negate(),
    separationVector: result.separationVector?.clone().negate(),
  }
}

export function traverseSafely(
  traverse: (guard: (callback: () => boolean) => boolean) => void,
) {
  let failure: unknown
  let failed = false
  traverse((callback) => {
    try {
      return callback()
    } catch (error) {
      failure = error
      failed = true
      return true
    }
  })
  if (failed) throw failure
}
