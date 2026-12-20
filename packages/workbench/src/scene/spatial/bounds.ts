import {Box3} from 'three'
import {Matrix3, Matrix4, Sphere, Vector3} from 'three'
import {OBB} from 'three/examples/jsm/math/OBB.js'
import {check} from './types'
import type {SpatialObject} from './types'
import {boxDistance, vector} from './geometry'
export function boundsOf(o: SpatialObject, space: 'world' | 'local' = 'world') {
  const box = o.geometry.boundingBox!.clone()
  const m = space === 'world' ? o.world : new Matrix4()
  const axes = [0, 1, 2].map((i) => new Vector3().setFromMatrixColumn(m, i))
  const half = box
    .getSize(new Vector3())
    .multiplyScalar(0.5)
    .multiply(new Vector3(...axes.map((v) => v.length())))
  axes.forEach((v) => v.normalize())
  const shear = axes.some((v, i) => Math.abs(v.dot(axes[(i + 1) % 3])) > 1e-10)
  const aabb = box.clone().applyMatrix4(m)
  if (m.determinant() < 0) axes[0].negate()
  const obb = shear
    ? new OBB().fromBox3(aabb)
    : new OBB(
        box.getCenter(new Vector3()).applyMatrix4(m),
        half,
        new Matrix3().setFromMatrix4(
          new Matrix4().makeBasis(axes[0], axes[1], axes[2]),
        ),
      )
  return {
    aabb,
    obb,
    sphere: new Sphere(obb.center.clone(), obb.halfSize.length()),
    conservative: shear,
  }
}
export type SpatialBounds = Box3 | OBB | Sphere
function validate(bound: SpatialBounds) {
  if (bound instanceof Box3) {
    vector(bound.min)
    vector(bound.max)
    check(!bound.isEmpty(), 'INVALID_INPUT', '包围盒为空')
    return
  }
  vector(bound.center)
  if (bound instanceof Sphere) {
    check(
      Number.isFinite(bound.radius) && bound.radius >= 0,
      'INVALID_INPUT',
      '球半径无效',
    )
    return
  }
  const axes = [0, 1, 2].map((i) =>
    new Vector3().fromArray(bound.rotation.elements, 3 * i),
  )
  check(
    vector(bound.halfSize)
      .toArray()
      .every((n) => n >= 0) &&
      axes.every(
        (axis, i) =>
          Math.abs(axis.lengthSq() - 1) < 1e-8 &&
          Math.abs(axis.dot(axes[(i + 1) % 3])) < 1e-8,
      ),
    'INVALID_INPUT',
    '有向包围盒无效',
  )
}
export function resizeBounds<T extends SpatialBounds>(
  box: T,
  padding: number,
): T {
  validate(box)
  check(Number.isFinite(padding), 'INVALID_INPUT', '边界增量无效')
  const result = box.clone()
  if (result instanceof Box3) result.expandByScalar(padding)
  else if (result instanceof Sphere) result.radius += padding
  else result.halfSize.addScalar(padding)
  validate(result)
  return result as T
}
function corners(box: OBB) {
  return Array.from({length: 8}, (_, i) =>
    new Vector3(i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1)
      .multiply(box.halfSize)
      .applyMatrix3(box.rotation)
      .add(box.center),
  )
}
function encloses(a: OBB | Sphere, b: OBB | Sphere) {
  if (b instanceof OBB) return corners(b).every((p) => a.containsPoint(p))
  if (a instanceof Sphere)
    return a.center.distanceTo(b.center) + b.radius <= a.radius
  const delta = b.center
    .clone()
    .sub(a.center)
    .applyMatrix3(a.rotation.clone().transpose())
  return [0, 1, 2].every(
    (i) =>
      Math.abs(delta.getComponent(i)) + b.radius <= a.halfSize.getComponent(i),
  )
}
// 线段至盒的平方距离在穿越各轴边界之间是分段二次函数。
function edgeDistance(a: OBB, b: OBB) {
  const inverse = b.rotation.clone().transpose()
  const points = corners(a).map((p) => p.sub(b.center).applyMatrix3(inverse))
  const half = b.halfSize
  let best = Infinity
  const pointA = new Vector3(),
    pointB = new Vector3()
  for (const [i, start] of points.entries())
    for (const bit of [1, 2, 4]) {
      if (i & bit) continue
      const delta = points[i | bit].clone().sub(start)
      const cuts = [0, 1]
      for (let k = 0; k < 3; k++) {
        const v = delta.getComponent(k)
        if (!v) continue
        for (const sign of [-1, 1]) {
          const t = (sign * half.getComponent(k) - start.getComponent(k)) / v
          if (t > 0 && t < 1) cuts.push(t)
        }
      }
      cuts.sort((x, y) => x - y)
      for (let j = 1; j < cuts.length; j++) {
        const lo = cuts[j - 1],
          hi = cuts[j],
          mid = (lo + hi) / 2
        let num = 0,
          den = 0
        for (let k = 0; k < 3; k++) {
          const origin = start.getComponent(k),
            d = delta.getComponent(k),
            h = half.getComponent(k)
          const x = origin + mid * d
          if (Math.abs(x) <= h) continue
          num += (Math.sign(x) * h - origin) * d
          den += d * d
        }
        const t = den ? Math.max(lo, Math.min(hi, num / den)) : mid
        const p = start.clone().addScaledVector(delta, t)
        const q = p.clone().clamp(half.clone().negate(), half)
        const d = p.distanceToSquared(q)
        if (d < best) {
          pointA.copy(p)
          pointB.copy(q)
          best = d
        }
      }
    }
  return {
    distance: Math.sqrt(best),
    pointA: pointA.applyMatrix3(b.rotation).add(b.center),
    pointB: pointB.applyMatrix3(b.rotation).add(b.center),
  }
}
export function compareBounds(first: SpatialBounds, second: SpatialBounds) {
  validate(first)
  validate(second)
  if (first instanceof Box3 && second instanceof Box3) {
    const pointA = first.clampPoint(
      second.getCenter(new Vector3()),
      new Vector3(),
    )
    const pointB = second.clampPoint(pointA, new Vector3())
    return {
      distance: boxDistance(first, second),
      intersects: first.intersectsBox(second),
      contains: first.containsBox(second),
      pointA,
      pointB,
    }
  }
  const a = first instanceof Box3 ? new OBB().fromBox3(first) : first
  const b = second instanceof Box3 ? new OBB().fromBox3(second) : second
  const contains = encloses(a, b)
  if (a instanceof Sphere || b instanceof Sphere) {
    const sphere = a instanceof Sphere ? a : (b as Sphere)
    const other = a === sphere ? b : a
    const p = other.clampPoint(sphere.center, new Vector3())
    const q = sphere.clampPoint(p, new Vector3())
    const distance = p.distanceTo(q)
    return {
      distance,
      contains,
      intersects: distance === 0,
      pointA: a === sphere ? q : p,
      pointB: a === sphere ? p : q,
    }
  }
  const ab = edgeDistance(a, b),
    ba = edgeDistance(b, a)
  const closest =
    ab.distance <= ba.distance
      ? ab
      : {pointA: ba.pointB, pointB: ba.pointA, distance: ba.distance}
  return {...closest, contains, intersects: closest.distance === 0}
}
