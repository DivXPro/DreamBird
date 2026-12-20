import {treeFor} from './cache'
import {Box3, Line3, Vector3} from 'three'
import {ExtendedTriangle} from 'three-mesh-bvh'
import {boxDistance, vector, worldTriangle} from './geometry'
import {budget, check} from './types'
import type {Budget, SpatialObject} from './types'
import {triangleContact} from './collision/triangle'
export function nearestSurface(
  o: SpatialObject,
  p: Vector3,
  options: Budget = {},
  sharedTick?: (cost: number) => void,
) {
  vector(p)
  const tick = sharedTick ?? budget(options)
  tick(0)
  let failure: unknown
  let distance = Infinity,
    faceIndex = -1
  const point = new Vector3(),
    candidate = new Vector3()
  treeFor(o.geometry, tick).shapecast({
    boundsTraverseOrder: (b) =>
      b.clone().applyMatrix4(o.world).distanceToPoint(p),
    intersectsBounds: (_b, _leaf, score) => score! <= distance,
    intersectsTriangle: (_, i) => {
      try {
        tick(1)
      } catch (error) {
        failure = error
        return true
      }
      const t = worldTriangle(o, i)
      if (!t.getArea()) return false
      t.closestPointToPoint(p, candidate)
      const d = candidate.distanceTo(p)
      if (d < distance || (d === distance && i < faceIndex)) {
        distance = d
        faceIndex = i
        point.copy(candidate)
      }
      return false
    },
  })
  if (failure instanceof Error) throw failure
  check(faceIndex >= 0, 'INVALID_GEOMETRY', '未找到有效三角形')
  return {point, distance, faceIndex}
}
export function meshDistance(
  a: SpatialObject,
  b: SpatialObject,
  options: Budget = {},
  sharedTick?: (cost: number) => void,
) {
  const tick = sharedTick ?? budget(options)
  tick(0)
  let failure: unknown
  const result = {
    distance: Infinity,
    pointA: new Vector3(),
    pointB: new Vector3(),
    faceA: -1,
    faceB: -1,
  }
  const p = new Vector3(),
    q = new Vector3(),
    line = new Line3()
  const lower = (box: Box3) =>
    boxDistance(box.clone().applyMatrix4(a.world), b.bounds)
  const other = treeFor(b.geometry, tick)
  treeFor(a.geometry, tick).shapecast({
    boundsTraverseOrder: lower,
    intersectsBounds: (_box, _leaf, score) => score! <= result.distance,
    intersectsTriangle: (_, i) => {
      const t = worldTriangle(a, i)
      if (!t.getArea()) return false
      const tri = new ExtendedTriangle(t.a, t.b, t.c)
      const box = new Box3().setFromPoints([t.a, t.b, t.c])
      other.shapecast({
        boundsTraverseOrder: (r) =>
          boxDistance(box, r.clone().applyMatrix4(b.world)),
        intersectsBounds: (_box, _leaf, score) => score! <= result.distance,
        intersectsTriangle: (_t, j) => {
          try {
            tick(1)
          } catch (error) {
            failure = error
            return true
          }
          const s = worldTriangle(b, j)
          if (!s.getArea()) return false
          function record(d: number) {
            if (d >= result.distance) return
            result.distance = d
            result.faceA = i
            result.faceB = j
            result.pointA.copy(p)
            result.pointB.copy(q)
          }
          const hit = triangleContact(t, s, 0)
          if (hit) {
            p.copy(hit.point)
            q.copy(p)
            record(0)
            return true
          }
          const vertices = [s.a, s.b, s.c]
          for (let k = 0; k < 3; k++) {
            line.set(vertices[k], vertices[(k + 1) % 3])
            record(tri.closestPointToSegment(line, p, q))
          }
          for (const v of [t.a, t.b, t.c]) {
            p.copy(v)
            s.closestPointToPoint(p, q)
            record(p.distanceTo(q))
          }
          return Boolean(failure) || result.distance === 0
        },
      })
      return Boolean(failure) || result.distance === 0
    },
  })
  if (failure instanceof Error) throw failure
  check(Number.isFinite(result.distance), 'INVALID_GEOMETRY', '网格无有效表面')
  return result
}
