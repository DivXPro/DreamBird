import {treeFor} from '../cache'
import {Matrix3, Ray, Triangle, Vector3} from 'three'
import type {Box3} from 'three'
import {backing} from '../readonly'
import {budget, scopedBudget, SpatialError} from '../types'
import type {Budget, SpatialObject} from '../types'
import {tolerance} from './result'

import {meshTopology, triangleCount} from './topology'

export {triangleCount}

export function isClosed(object: SpatialObject, tick = budget({})): boolean {
  return meshTopology(object, tick).state === 'CLOSED'
}

type Membership = 'inside' | 'boundary' | 'outside' | 'unknown'

const rays = [
  new Vector3(1, 0.37201, 0.71919).normalize(),
  new Vector3(-0.45817, 1, 0.26971).normalize(),
  new Vector3(0.23813, -0.58199, 1).normalize(),
]

export type PointClassifier = ((point: Vector3) => Membership) & {
  bounds: Box3
  translate: (x: number, y: number, z: number) => void
}

function rayHitsBox(
  box: Box3,
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  ix: number,
  iy: number,
  iz: number,
) {
  let lo = 0,
    hi = Infinity
  if (dx === 0) {
    if (ox < box.min.x || ox > box.max.x) return false
  } else {
    const a = (box.min.x - ox) * ix,
      b = (box.max.x - ox) * ix
    if (a < b) {
      if (a > lo) lo = a
      if (b < hi) hi = b
    } else {
      if (b > lo) lo = b
      if (a < hi) hi = a
    }
    if (hi < lo) return false
  }
  if (dy === 0) {
    if (oy < box.min.y || oy > box.max.y) return false
  } else {
    const a = (box.min.y - oy) * iy,
      b = (box.max.y - oy) * iy
    if (a < b) {
      if (a > lo) lo = a
      if (b < hi) hi = b
    } else {
      if (b > lo) lo = b
      if (a < hi) hi = a
    }
    if (hi < lo) return false
  }
  if (dz === 0) return oz >= box.min.z && oz <= box.max.z
  const a = (box.min.z - oz) * iz,
    b = (box.max.z - oz) * iz
  if (a < b) {
    if (a > lo) lo = a
    if (b < hi) hi = b
  } else {
    if (b > lo) lo = b
    if (a < hi) hi = a
  }
  return hi >= lo
}

const ascending = (a: number, b: number) => a - b

export function pointClassifier(
  object: SpatialObject,
  epsilon: number,
  tick: (cost: number) => void = budget({}),
  options?: Budget,
): PointClassifier {
  const inverse = object.world.clone().invert()
  const e = inverse.elements
  const worldElements = object.world.elements
  const localEpsilon =
    epsilon * Math.hypot(e[0], e[1], e[2], e[4], e[5], e[6], e[8], e[9], e[10])
  const worldLinear = new Matrix3().setFromMatrix4(object.world)
  const bounds = object.bounds.clone()
  const baseMinX = object.bounds.min.x - epsilon
  const baseMinY = object.bounds.min.y - epsilon
  const baseMinZ = object.bounds.min.z - epsilon
  const baseMaxX = object.bounds.max.x + epsilon
  const baseMaxY = object.bounds.max.y + epsilon
  const baseMaxZ = object.bounds.max.z + epsilon
  bounds.min.set(baseMinX, baseMinY, baseMinZ)
  bounds.max.set(baseMaxX, baseMaxY, baseMaxZ)
  const tree = treeFor(object.geometry, tick)
  const closed = meshTopology(object, tick, options).state === 'CLOSED'
  const closest = new Vector3()
  const local = new Vector3()
  const world = new Triangle()
  const query = new Vector3()
  const ray = new Ray()
  const localDirection = new Vector3()
  const worldDirection = new Vector3()
  const hitPoint = new Vector3()
  const hits: number[] = []
  const epsilonSq = epsilon * epsilon
  const localEpsilonSq = localEpsilon * localEpsilon
  let tx = 0,
    ty = 0,
    tz = 0
  let ox = 0,
    oy = 0,
    oz = 0,
    dx = 0,
    dy = 0,
    dz = 0,
    ix = 0,
    iy = 0,
    iz = 0
  let boundary = false
  let failure: unknown
  let failed = false
  const boundaryCallbacks = {
    intersectsBounds: (box: Box3) => {
      const dx = Math.max(box.min.x - local.x, 0, local.x - box.max.x)
      const dy = Math.max(box.min.y - local.y, 0, local.y - box.max.y)
      const dz = Math.max(box.min.z - local.z, 0, local.z - box.max.z)
      return dx * dx + dy * dy + dz * dz <= localEpsilonSq
    },
    intersectsTriangle: (triangle: Triangle) => {
      try {
        tick?.(1)
        const m = worldElements
        const a = triangle.a,
          b = triangle.b,
          c = triangle.c
        world.a.set(
          m[0] * a.x + m[4] * a.y + m[8] * a.z + m[12] + tx,
          m[1] * a.x + m[5] * a.y + m[9] * a.z + m[13] + ty,
          m[2] * a.x + m[6] * a.y + m[10] * a.z + m[14] + tz,
        )
        world.b.set(
          m[0] * b.x + m[4] * b.y + m[8] * b.z + m[12] + tx,
          m[1] * b.x + m[5] * b.y + m[9] * b.z + m[13] + ty,
          m[2] * b.x + m[6] * b.y + m[10] * b.z + m[14] + tz,
        )
        world.c.set(
          m[0] * c.x + m[4] * c.y + m[8] * c.z + m[12] + tx,
          m[1] * c.x + m[5] * c.y + m[9] * c.z + m[13] + ty,
          m[2] * c.x + m[6] * c.y + m[10] * c.z + m[14] + tz,
        )
        world.closestPointToPoint(query, closest)
        const dx = closest.x - query.x,
          dy = closest.y - query.y,
          dz = closest.z - query.z
        if (dx * dx + dy * dy + dz * dz <= epsilonSq) {
          boundary = true
          return true
        }
        return false
      } catch (error) {
        failure = error
        failed = true
        return true
      }
    },
  }
  const rayCallbacks = {
    intersectsBounds: (box: Box3) =>
      rayHitsBox(box, ox, oy, oz, dx, dy, dz, ix, iy, iz),
    intersectsTriangle: (triangle: Triangle) => {
      try {
        tick?.(1)
      } catch (error) {
        failed = true
        failure = error
        return true
      }
      const hit = ray.intersectTriangle(
        triangle.a,
        triangle.b,
        triangle.c,
        false,
        hitPoint,
      )
      if (hit)
        hits.push(
          (hitPoint.x - ox) * dx +
            (hitPoint.y - oy) * dy +
            (hitPoint.z - oz) * dz,
        )
      return false
    },
  }
  const classify = ((point: Vector3): Membership => {
    if (!bounds.containsPoint(point)) return 'outside'
    query.copy(point)
    const px = point.x - tx,
      py = point.y - ty,
      pz = point.z - tz
    local.set(
      e[0] * px + e[4] * py + e[8] * pz + e[12],
      e[1] * px + e[5] * py + e[9] * pz + e[13],
      e[2] * px + e[6] * py + e[10] * pz + e[14],
    )
    boundary = false
    failed = false
    tree.shapecast(boundaryCallbacks)
    if (failed) {
      failed = false
      throw failure
    }
    if (boundary) return 'boundary'
    if (!closed) return 'unknown'

    let inside = 0
    for (let i = 0; i < rays.length; i++) {
      tick?.(0)
      localDirection.copy(rays[i]).transformDirection(inverse)
      ray.origin.copy(local)
      ray.direction.copy(localDirection)
      const worldPerLocal = worldDirection
        .copy(localDirection)
        .applyMatrix3(worldLinear)
        .length()
      ox = local.x
      oy = local.y
      oz = local.z
      dx = localDirection.x
      dy = localDirection.y
      dz = localDirection.z
      ix = dx === 0 ? 0 : 1 / dx
      iy = dy === 0 ? 0 : 1 / dy
      iz = dz === 0 ? 0 : 1 / dz
      hits.length = 0
      tree.shapecast(rayCallbacks)
      if (failed) throw failure
      if (hits.length > 1) hits.sort(ascending)
      let crossings = 0
      let previous = -Infinity
      for (const distance of hits) {
        if ((distance - previous) * worldPerLocal > epsilon) crossings++
        previous = distance
      }
      inside += crossings % 2
      if (inside >= 2) return 'inside'
      if (inside + (rays.length - 1 - i) < 2) return 'outside'
    }
    return inside >= 2 ? 'inside' : 'outside'
  }) as PointClassifier
  classify.bounds = bounds
  classify.translate = (x, y, z) => {
    tx = x
    ty = y
    tz = z
    bounds.min.set(baseMinX + x, baseMinY + y, baseMinZ + z)
    bounds.max.set(baseMaxX + x, baseMaxY + y, baseMaxZ + z)
  }
  return classify
}

export function containsMeshPoint(
  object: SpatialObject,
  point: Vector3,
  options: Budget = {},
): boolean | null {
  try {
    const context = scopedBudget(options)
    const tick = budget(context)
    const containment = pointClassifier(
      object,
      tolerance(object.bounds, object.bounds),
      tick,
      context,
    )(point)
    return containment === 'unknown' ? null : containment !== 'outside'
  } catch (error) {
    if (error instanceof SpatialError && error.code === 'BUDGET_EXCEEDED')
      return null
    throw error
  }
}

export function surfaceMembership(
  object: SpatialObject,
  classify: PointClassifier,
  tick: (cost: number) => void,
  singleShell = false,
  tested?: Uint8Array,
) {
  const geometry = backing(object.geometry)
  const positions = geometry.attributes.position
  const index = geometry.index
  const total = triangleCount(geometry)
  const start = Math.floor(geometry.drawRange.start / 3)
  const end = Math.min(total, start + geometry.drawRange.count / 3)
  const matrix = object.world.elements
  const limit = classify.bounds
  const inverse = object.world.clone().invert().elements
  let localMinX = Infinity,
    localMinY = Infinity,
    localMinZ = Infinity,
    localMaxX = -Infinity,
    localMaxY = -Infinity,
    localMaxZ = -Infinity
  for (let i = 0; i < 8; i++) {
    const x = i & 1 ? limit.max.x : limit.min.x
    const y = i & 2 ? limit.max.y : limit.min.y
    const z = i & 4 ? limit.max.z : limit.min.z
    const lx = inverse[0] * x + inverse[4] * y + inverse[8] * z + inverse[12]
    const ly = inverse[1] * x + inverse[5] * y + inverse[9] * z + inverse[13]
    const lz = inverse[2] * x + inverse[6] * y + inverse[10] * z + inverse[14]
    if (lx < localMinX) localMinX = lx
    if (ly < localMinY) localMinY = ly
    if (lz < localMinZ) localMinZ = lz
    if (lx > localMaxX) localMaxX = lx
    if (ly > localMaxY) localMaxY = ly
    if (lz > localMaxZ) localMaxZ = lz
  }
  const contiguous =
    !(positions as {isInterleavedBufferAttribute?: boolean})
      .isInterleavedBufferAttribute &&
    positions.itemSize === 3 &&
    ArrayBuffer.isView(positions.array)
  const values = positions.array as ArrayLike<number>
  const indices =
    index &&
    !(index as {isInterleavedBufferAttribute?: boolean})
      .isInterleavedBufferAttribute
      ? (index.array as ArrayLike<number>)
      : undefined
  const marks =
    tested && tested.length >= positions.count
      ? tested
      : new Uint8Array(positions.count)
  marks.fill(0)
  const point = new Vector3()
  let inside = false,
    outside = false
  for (let face = start; face < end; face++) {
    tick(1)
    const base = face * 3
    let a: number, b: number, c: number
    if (indices) {
      a = indices[base]
      b = indices[base + 1]
      c = indices[base + 2]
    } else if (index) {
      a = index.getX(base)
      b = index.getX(base + 1)
      c = index.getX(base + 2)
    } else {
      a = base
      b = base + 1
      c = base + 2
    }
    let ax: number, ay: number, az: number
    let bx: number, by: number, bz: number
    let cx: number, cy: number, cz: number
    if (contiguous) {
      const ao = a * 3,
        bo = b * 3,
        co = c * 3
      ax = values[ao]
      ay = values[ao + 1]
      az = values[ao + 2]
      bx = values[bo]
      by = values[bo + 1]
      bz = values[bo + 2]
      cx = values[co]
      cy = values[co + 1]
      cz = values[co + 2]
    } else {
      ax = positions.getX(a)
      ay = positions.getY(a)
      az = positions.getZ(a)
      bx = positions.getX(b)
      by = positions.getY(b)
      bz = positions.getZ(b)
      cx = positions.getX(c)
      cy = positions.getY(c)
      cz = positions.getZ(c)
    }
    const ux = bx - ax,
      uy = by - ay,
      uz = bz - az
    const vx = cx - ax,
      vy = cy - ay,
      vz = cz - az
    const nx = uy * vz - uz * vy
    const ny = uz * vx - ux * vz
    const nz = ux * vy - uy * vx
    if (nx * nx + ny * ny + nz * nz === 0) continue
    if (
      Math.max(ax, bx, cx) < localMinX ||
      Math.min(ax, bx, cx) > localMaxX ||
      Math.max(ay, by, cy) < localMinY ||
      Math.min(ay, by, cy) > localMaxY ||
      Math.max(az, bz, cz) < localMinZ ||
      Math.min(az, bz, cz) > localMaxZ
    ) {
      outside = true
      if (inside || singleShell) return {inside, outside}
      continue
    }
    const wax = matrix[0] * ax + matrix[4] * ay + matrix[8] * az + matrix[12]
    const way = matrix[1] * ax + matrix[5] * ay + matrix[9] * az + matrix[13]
    const waz = matrix[2] * ax + matrix[6] * ay + matrix[10] * az + matrix[14]
    const wbx = matrix[0] * bx + matrix[4] * by + matrix[8] * bz + matrix[12]
    const wby = matrix[1] * bx + matrix[5] * by + matrix[9] * bz + matrix[13]
    const wbz = matrix[2] * bx + matrix[6] * by + matrix[10] * bz + matrix[14]
    const wcx = matrix[0] * cx + matrix[4] * cy + matrix[8] * cz + matrix[12]
    const wcy = matrix[1] * cx + matrix[5] * cy + matrix[9] * cz + matrix[13]
    const wcz = matrix[2] * cx + matrix[6] * cy + matrix[10] * cz + matrix[14]
    if (
      Math.max(wax, wbx, wcx) < limit.min.x ||
      Math.min(wax, wbx, wcx) > limit.max.x ||
      Math.max(way, wby, wcy) < limit.min.y ||
      Math.min(way, wby, wcy) > limit.max.y ||
      Math.max(waz, wbz, wcz) < limit.min.z ||
      Math.min(waz, wbz, wcz) > limit.max.z
    ) {
      outside = true
      if (inside || singleShell) return {inside, outside}
      continue
    }
    if (!marks[a]) {
      marks[a] = 1
      point.set(wax, way, waz)
      const membership = classify(point)
      if (membership === 'inside') inside = true
      else if (membership === 'outside') outside = true
      if ((inside && outside) || (singleShell && (inside || outside)))
        return {inside, outside}
    }
    if (!marks[b]) {
      marks[b] = 1
      point.set(wbx, wby, wbz)
      const membership = classify(point)
      if (membership === 'inside') inside = true
      else if (membership === 'outside') outside = true
      if ((inside && outside) || (singleShell && (inside || outside)))
        return {inside, outside}
    }
    if (!marks[c]) {
      marks[c] = 1
      point.set(wcx, wcy, wcz)
      const membership = classify(point)
      if (membership === 'inside') inside = true
      else if (membership === 'outside') outside = true
      if ((inside && outside) || (singleShell && (inside || outside)))
        return {inside, outside}
    }
    point.set(
      (wax + wbx + wcx) / 3,
      (way + wby + wcy) / 3,
      (waz + wbz + wcz) / 3,
    )
    const membership = classify(point)
    if (membership === 'inside') inside = true
    else if (membership === 'outside') outside = true
    if ((inside && outside) || (singleShell && (inside || outside)))
      return {inside, outside}
  }
  return {inside, outside}
}
