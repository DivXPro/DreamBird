import {treeFor} from '../cache'
import type {Matrix4} from 'three'
import {Box3, Triangle, Vector3} from 'three'
import type {SpatialObject} from '../types'
import {worldTriangle} from '../geometry'
import {traverseSafely} from '../collision/result'

export const epsilon = 1e-7

export function vertices(triangle: Triangle): readonly Vector3[] {
  return [triangle.a, triangle.b, triangle.c]
}

export function triangleCount(object: SpatialObject): number {
  return (
    (object.geometry.index?.count ??
      object.geometry.getAttribute('position').count) / 3
  )
}

export function trianglesInBox(
  object: SpatialObject,
  frame: Matrix4,
  accept: (box: Box3) => boolean,
  visit: (triangle: Triangle, faceIndex: number) => void,
  tick: (cost: number) => void,
): void {
  const transform = frame.clone().multiply(object.world)
  const bounds = new Box3()
  traverseSafely((guard) =>
    treeFor(object.geometry, tick).shapecast({
      intersectsBounds: (box) =>
        guard(() => {
          tick(0)
          return accept(bounds.copy(box).applyMatrix4(transform))
        }),
      intersectsTriangle: (triangle, faceIndex) =>
        guard(() => {
          tick(1)
          visit(
            new Triangle(
              triangle.a.clone().applyMatrix4(transform),
              triangle.b.clone().applyMatrix4(transform),
              triangle.c.clone().applyMatrix4(transform),
            ),
            faceIndex,
          )
          return false
        }),
    }),
  )
}

export function projectedOverlap(a: Box3, b: Box3): boolean {
  return (
    a.min.x <= b.max.x + epsilon &&
    b.min.x <= a.max.x + epsilon &&
    a.min.z <= b.max.z + epsilon &&
    b.min.z <= a.max.z + epsilon
  )
}

function heightAt(triangle: Triangle, normal: Vector3, point: Vector3): number {
  return (
    triangle.a.y -
    (normal.x * (point.x - triangle.a.x) +
      normal.z * (point.z - triangle.a.z)) /
      normal.y
  )
}

function insideProjection(
  triangle: Triangle,
  point: Vector3,
  normal: Vector3,
): boolean {
  if (Math.abs(normal.y) <= epsilon) return false
  const orientation = Math.sign(triangle.getNormal(new Vector3()).y)
  return (
    triangle.containsPoint(
      new Vector3(point.x, heightAt(triangle, normal, point), point.z),
    ) ||
    [triangle.a, triangle.b, triangle.c].every((a, i, corners) => {
      const b = corners[(i + 1) % 3]
      const cross =
        (point.x - a.x) * (b.z - a.z) - (point.z - a.z) * (b.x - a.x)
      return orientation * cross >= -epsilon * Math.hypot(b.x - a.x, b.z - a.z)
    })
  )
}

export function contactPoints(
  source: Triangle,
  support: Triangle,
  supportNormal: Vector3,
  add: (point: Vector3, sourceHeight: number) => void,
): void {
  const sourceNormal = source.getNormal(new Vector3())
  const sourceCorners = vertices(source)
  const supportCorners = vertices(support)
  for (const a of sourceCorners) {
    if (insideProjection(support, a, supportNormal)) {
      add(new Vector3(a.x, heightAt(support, supportNormal, a), a.z), a.y)
    }
  }
  for (const a of supportCorners) {
    if (insideProjection(source, a, sourceNormal))
      add(a, heightAt(source, sourceNormal, a))
  }
  for (const [i, a] of sourceCorners.entries()) {
    const b = sourceCorners[(i + 1) % 3]
    const ux = b.x - a.x
    const uz = b.z - a.z
    for (const [j, c] of supportCorners.entries()) {
      const d = supportCorners[(j + 1) % 3]
      const vx = d.x - c.x
      const vz = d.z - c.z
      const det = ux * vz - uz * vx
      if (Math.abs(det) <= epsilon * Math.hypot(ux, uz) * Math.hypot(vx, vz))
        continue
      const x = c.x - a.x
      const z = c.z - a.z
      const t = (x * vz - z * vx) / det
      const s = (x * uz - z * ux) / det
      if (t < -epsilon || t > 1 + epsilon || s < -epsilon || s > 1 + epsilon)
        continue
      add(c.clone().lerp(d, s), a.y + (b.y - a.y) * t)
    }
  }
}

function turn(a: Vector3, b: Vector3, c: Vector3): number {
  return (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x)
}

function halfHull(points: readonly Vector3[]): Vector3[] {
  const hull: Vector3[] = []
  for (const point of points) {
    while (
      hull.length >= 2 &&
      turn(hull[hull.length - 2], hull[hull.length - 1], point) <= 0
    ) {
      hull.pop()
    }
    hull.push(point)
  }
  return hull.slice(0, -1)
}

export function hasStableContact(points: Vector3[], center: Vector3): boolean {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.z - b.z)
  const hull = [...halfHull(sorted), ...halfHull(sorted.reverse())]
  return (
    hull.length >= 3 &&
    hull.every((a, i) => {
      const b = hull[(i + 1) % hull.length]
      return turn(a, b, center) > epsilon * Math.hypot(a.x - b.x, a.z - b.z)
    })
  )
}

export function getContactBounds(
  object: SpatialObject,
  frame: Matrix4,
  tick?: (cost: number) => void,
): Box3 {
  const bounds = new Box3()
  const triangleCountForObject = triangleCount(object)
  for (let face = 0; face < triangleCountForObject; face++) {
    tick?.(1)
    for (const point of vertices(worldTriangle(object, face))) {
      bounds.expandByPoint(point.applyMatrix4(frame))
    }
  }
  return bounds
}

export function exactBounds(
  parts: readonly SpatialObject[],
  frame: Matrix4,
  tick: (cost: number) => void,
): Box3 {
  const result = new Box3()
  for (const part of parts) result.union(getContactBounds(part, frame, tick))
  return result
}
