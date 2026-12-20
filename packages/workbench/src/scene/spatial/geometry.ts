import {backing} from './readonly'
import type {Box3, BufferAttribute, BufferGeometry, Matrix4} from 'three'
import {Triangle} from 'three'
import type {Vector3} from 'three'
import type {SpatialObject} from './types'
import {check} from './types'
export function validMatrix(m: Matrix4) {
  const e = m.elements
  check(
    e.every(Number.isFinite) &&
      e[3] === 0 &&
      e[7] === 0 &&
      e[11] === 0 &&
      e[15] === 1 &&
      Number.isFinite(m.determinant()) &&
      m.determinant() !== 0,
    'INVALID_TRANSFORM',
    '矩阵必须为可逆仿射变换',
  )
}
export function vector(v: Vector3) {
  check(
    Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z),
    'INVALID_INPUT',
    '坐标无效',
  )
  return v
}
export function worldTriangleInto(
  o: SpatialObject,
  face: number,
  target: Triangle,
) {
  const g = backing(o.geometry)
  const positions = g.attributes.position
  const index = g.index
  let a = face * 3,
    b = a + 1,
    c = a + 2
  if (
    index &&
    !(index as {isInterleavedBufferAttribute?: boolean})
      .isInterleavedBufferAttribute
  ) {
    const values = index.array as ArrayLike<number>
    a = values[face * 3]
    b = values[face * 3 + 1]
    c = values[face * 3 + 2]
  } else if (index) {
    a = index.getX(face * 3)
    b = index.getX(face * 3 + 1)
    c = index.getX(face * 3 + 2)
  }
  const e = o.world.elements
  const contiguous =
    !(positions as {isInterleavedBufferAttribute?: boolean})
      .isInterleavedBufferAttribute &&
    positions.itemSize === 3 &&
    ArrayBuffer.isView(positions.array)
  if (contiguous) {
    const p = positions.array as ArrayLike<number>
    const ai = a * 3,
      bi = b * 3,
      ci = c * 3
    target.a.set(
      e[0] * p[ai] + e[4] * p[ai + 1] + e[8] * p[ai + 2] + e[12],
      e[1] * p[ai] + e[5] * p[ai + 1] + e[9] * p[ai + 2] + e[13],
      e[2] * p[ai] + e[6] * p[ai + 1] + e[10] * p[ai + 2] + e[14],
    )
    target.b.set(
      e[0] * p[bi] + e[4] * p[bi + 1] + e[8] * p[bi + 2] + e[12],
      e[1] * p[bi] + e[5] * p[bi + 1] + e[9] * p[bi + 2] + e[13],
      e[2] * p[bi] + e[6] * p[bi + 1] + e[10] * p[bi + 2] + e[14],
    )
    target.c.set(
      e[0] * p[ci] + e[4] * p[ci + 1] + e[8] * p[ci + 2] + e[12],
      e[1] * p[ci] + e[5] * p[ci + 1] + e[9] * p[ci + 2] + e[13],
      e[2] * p[ci] + e[6] * p[ci + 1] + e[10] * p[ci + 2] + e[14],
    )
  } else {
    target.a.fromBufferAttribute(positions, a).applyMatrix4(o.world)
    target.b.fromBufferAttribute(positions, b).applyMatrix4(o.world)
    target.c.fromBufferAttribute(positions, c).applyMatrix4(o.world)
  }
  return target
}
export function worldTriangle(o: SpatialObject, face: number) {
  return worldTriangleInto(o, face, new Triangle())
}
export type WorldVertexCache = {
  values: Float64Array
  index?: BufferAttribute
  indices?: ArrayLike<number>
}
const worldVertexCaches = new WeakMap<
  SpatialObject,
  {
    geometry: BufferGeometry
    transformVersion: string
    data: WorldVertexCache
  }
>()
const worldVertexCacheLimit = 100000
export function worldVertexCache(o: SpatialObject): WorldVertexCache {
  const cached = worldVertexCaches.get(o)
  if (
    cached &&
    cached.geometry === o.geometry &&
    cached.transformVersion === o.transformVersion
  )
    return cached.data
  const geometry = backing(o.geometry)
  const positions = geometry.attributes.position
  const index = geometry.index ?? undefined
  const e = o.world.elements
  const count = positions.count
  const values = new Float64Array(count * 3)
  const contiguous =
    !(positions as {isInterleavedBufferAttribute?: boolean})
      .isInterleavedBufferAttribute &&
    positions.itemSize === 3 &&
    ArrayBuffer.isView(positions.array)
  if (contiguous) {
    const p = positions.array as ArrayLike<number>
    for (let i = 0; i < count; i++) {
      const k = i * 3
      const x = p[k],
        y = p[k + 1],
        z = p[k + 2]
      values[k] = e[0] * x + e[4] * y + e[8] * z + e[12]
      values[k + 1] = e[1] * x + e[5] * y + e[9] * z + e[13]
      values[k + 2] = e[2] * x + e[6] * y + e[10] * z + e[14]
    }
  } else {
    for (let i = 0; i < count; i++) {
      const k = i * 3
      const x = positions.getX(i),
        y = positions.getY(i),
        z = positions.getZ(i)
      values[k] = e[0] * x + e[4] * y + e[8] * z + e[12]
      values[k + 1] = e[1] * x + e[5] * y + e[9] * z + e[13]
      values[k + 2] = e[2] * x + e[6] * y + e[10] * z + e[14]
    }
  }
  const indices =
    index &&
    !(index as {isInterleavedBufferAttribute?: boolean})
      .isInterleavedBufferAttribute
      ? (index.array as ArrayLike<number>)
      : undefined
  const result = {values, index, indices}
  if (count <= worldVertexCacheLimit)
    worldVertexCaches.set(o, {
      geometry: o.geometry,
      transformVersion: o.transformVersion,
      data: result,
    })
  return result
}
export function cachedWorldTriangleInto(
  face: number,
  target: Triangle,
  cache: WorldVertexCache,
  ox = 0,
  oy = 0,
  oz = 0,
) {
  const index = cache.index
  let a = face * 3,
    b = a + 1,
    c = a + 2
  if (cache.indices) {
    const indices = cache.indices
    a = indices[face * 3]
    b = indices[face * 3 + 1]
    c = indices[face * 3 + 2]
  } else if (index) {
    a = index.getX(face * 3)
    b = index.getX(face * 3 + 1)
    c = index.getX(face * 3 + 2)
  }
  const values = cache.values
  const ai = a * 3,
    bi = b * 3,
    ci = c * 3
  target.a.set(values[ai] + ox, values[ai + 1] + oy, values[ai + 2] + oz)
  target.b.set(values[bi] + ox, values[bi + 1] + oy, values[bi + 2] + oz)
  target.c.set(values[ci] + ox, values[ci + 1] + oy, values[ci + 2] + oz)
  return target
}
export function moved(o: SpatialObject, world: Matrix4): SpatialObject {
  validMatrix(world)
  return {
    id: o.id,
    type: o.type,
    geometryId: o.geometryId,
    geometryVersion: o.geometryVersion,
    instanceId: o.instanceId,
    parentId: o.parentId,
    ancestors: o.ancestors,
    materials: o.materials,
    bones: o.bones,
    materialVersion: o.materialVersion,
    visible: o.visible,
    geometry: o.geometry,
    get bvh() {
      return o.bvh
    },
    world: world.clone(),
    local: o.local.clone().multiply(o.world.clone().invert()).multiply(world),
    bounds: o.geometry.boundingBox!.clone().applyMatrix4(world),
    transformVersion: world.elements.join(','),
  }
}
export function translated(
  o: SpatialObject,
  x: number,
  y: number,
  z: number,
): SpatialObject {
  const world = o.world.clone()
  world.elements[12] += x
  world.elements[13] += y
  world.elements[14] += z
  const bounds = o.bounds.clone()
  bounds.min.x += x
  bounds.min.y += y
  bounds.min.z += z
  bounds.max.x += x
  bounds.max.y += y
  bounds.max.z += z
  return {
    id: o.id,
    type: o.type,
    geometryId: o.geometryId,
    geometryVersion: o.geometryVersion,
    instanceId: o.instanceId,
    parentId: o.parentId,
    ancestors: o.ancestors,
    materials: o.materials,
    bones: o.bones,
    materialVersion: o.materialVersion,
    visible: o.visible,
    geometry: o.geometry,
    get bvh() {
      return o.bvh
    },
    world,
    local: o.local,
    bounds,
    transformVersion: o.transformVersion,
  }
}
export function boxDistance(a: Box3, b: Box3) {
  return Math.hypot(
    ...(['x', 'y', 'z'] as const).map((k) =>
      Math.max(0, a.min[k] - b.max[k], b.min[k] - a.max[k]),
    ),
  )
}
