import {meshTopology} from './collision/topology'
import {treeFor} from './cache'
import {Box3, DoubleSide, Ray, Sphere, Vector2, Vector3} from 'three'
import type {BufferAttribute, BufferGeometry} from 'three'
import {OBB} from 'three/examples/jsm/math/OBB.js'
import {backing} from './readonly'
import {boundsOf} from './bounds'
import {vector} from './geometry'
import {visitSpatialRay} from './rayVisitor'
import {nearestSurface, meshDistance} from './distance'
import {containsMeshPoint, pointClassifier} from './collision/solid'
import {collideMeshes, collideMeshPair} from './collision/mesh'
import {tolerance, traverseSafely} from './collision/result'
import {createSpatialTargetResolver, matchesTargetSet} from './targets'
import type {SpatialTarget} from './targets'
import {budget, check, scopedBudget, chargeCandidates} from './types'
import type {Budget, SpatialIndex, SpatialObject} from './types'
export type QueryOptions = Budget & {
  include?: readonly string[]
  exclude?: readonly string[]
  types?: readonly string[]
  ancestor?: string
  visibleOnly?: boolean
  maxDistance?: number
  limit?: number
  region?: Box3
}
function compare(
  a: {objectId: string; distance: number; faceIndex: number},
  b: typeof a,
) {
  return (
    a.distance - b.distance ||
    (a.objectId < b.objectId
      ? -1
      : a.objectId > b.objectId
        ? 1
        : a.faceIndex - b.faceIndex)
  )
}
function filter(options: QueryOptions) {
  const {
    include,
    exclude,
    types,
    ancestor,
    visibleOnly = true,
    maxDistance,
    limit,
    region,
  } = options
  check(
    maxDistance === undefined ||
      (Number.isFinite(maxDistance) && maxDistance >= 0),
    'INVALID_INPUT',
    '距离无效',
  )
  check(
    limit === undefined ||
      (Number.isSafeInteger(limit) && limit > 0 && limit <= 100000),
    'INVALID_INPUT',
    '返回数量无效',
  )
  if (region) {
    vector(region.min)
    vector(region.max)
    check(!region.isEmpty(), 'INVALID_INPUT', '过滤区域为空')
  }
  const included = include && new Set(include),
    excluded = exclude && new Set(exclude)
  return (o: SpatialObject) =>
    (!visibleOnly || o.visible) &&
    (!included || matchesTargetSet(o, included)) &&
    !(excluded && matchesTargetSet(o, excluded)) &&
    (!types || types.includes(o.type)) &&
    (!ancestor || o.ancestors.includes(ancestor)) &&
    (!region || region.intersectsBox(o.bounds))
}
type GeometryInfo = {
  g: BufferGeometry
  p: BufferAttribute
  indices: BufferAttribute | null
  count: number
  start: number
  end: number
  positions?: ArrayLike<number>
  order?: ArrayLike<number>
}
const geometryInfos = new WeakMap<BufferGeometry, GeometryInfo>()
function geometryInfo(view: BufferGeometry): GeometryInfo {
  const cached = geometryInfos.get(view)
  if (cached) return cached
  const g = backing(view)
  const p = g.attributes.position as BufferAttribute | undefined
  check(p, 'INVALID_GEOMETRY', '缺少顶点')
  const indices = g.index as BufferAttribute | null
  const interleaved = (attribute: BufferAttribute | null) =>
    Boolean(
      (
        attribute as unknown as {
          isInterleavedBufferAttribute?: boolean
        }
      )?.isInterleavedBufferAttribute,
    )
  const count = (indices ?? p).count
  const start = g.drawRange.start
  const info: GeometryInfo = {
    g,
    p,
    indices,
    count,
    start,
    end: Math.min(count, start + g.drawRange.count),
    positions:
      p.itemSize === 3 && !p.normalized && !interleaved(p)
        ? p.array
        : undefined,
    order:
      indices &&
      indices.itemSize === 1 &&
      !indices.normalized &&
      !interleaved(indices)
        ? indices.array
        : undefined,
  }
  geometryInfos.set(view, info)
  return info
}
// 与 Three.js Ray.intersectTriangle 的水密算法一致，直接读取标量以复用临时量。
function intersectTriangle(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
  target: Vector3,
) {
  const aox = ax - ox,
    aoy = ay - oy,
    aoz = az - oz
  const boy = by - oy,
    boz = bz - oz
  const coy = cy - oy,
    coz = cz - oz
  const adx = Math.abs(dx),
    ady = Math.abs(dy),
    adz = Math.abs(dz)
  let dkx: number,
    dky: number,
    dkz: number,
    akx: number,
    aky: number,
    akz: number,
    bkx: number,
    bky: number,
    bkz: number,
    ckx: number,
    cky: number,
    ckz: number
  if (adx >= ady && adx >= adz) {
    dkz = dx
    akz = aox
    bkz = bx - ox
    ckz = cx - ox
    if (dx >= 0) {
      dkx = dy
      dky = dz
      akx = aoy
      aky = aoz
      bkx = boy
      bky = boz
      ckx = coy
      cky = coz
    } else {
      dkx = dz
      dky = dy
      akx = aoz
      aky = aoy
      bkx = boz
      bky = boy
      ckx = coz
      cky = coy
    }
  } else if (ady >= adz) {
    dkz = dy
    akz = aoy
    bkz = boy
    ckz = coy
    if (dy >= 0) {
      dkx = dz
      dky = dx
      akx = aoz
      aky = aox
      bkx = boz
      bky = bx - ox
      ckx = coz
      cky = cx - ox
    } else {
      dkx = dx
      dky = dz
      akx = aox
      aky = aoz
      bkx = bx - ox
      bky = boz
      ckx = cx - ox
      cky = coz
    }
  } else {
    dkz = dz
    akz = aoz
    bkz = boz
    ckz = coz
    if (dz >= 0) {
      dkx = dx
      dky = dy
      akx = aox
      aky = aoy
      bkx = bx - ox
      bky = boy
      ckx = cx - ox
      cky = coy
    } else {
      dkx = dy
      dky = dx
      akx = aoy
      aky = aox
      bkx = boy
      bky = bx - ox
      ckx = coy
      cky = cx - ox
    }
  }
  if (dkz === 0) return false
  const sx = dkx / dkz,
    sy = dky / dkz,
    sz = 1 / dkz
  const au = akx - sx * akz,
    av = aky - sy * akz
  const bu = bkx - sx * bkz,
    bv = bky - sy * bkz
  const cu = ckx - sx * ckz,
    cv = cky - sy * ckz
  const u = cu * bv - cv * bu
  const v = au * cv - av * cu
  const w = bu * av - bv * au
  if ((u < 0 || v < 0 || w < 0) && (u > 0 || v > 0 || w > 0)) return false
  const det = u + v + w
  if (det === 0) return false
  const tScaled = sz * (u * akz + v * bkz + w * ckz)
  if (det > 0 ? tScaled < 0 : tScaled > 0) return false
  const t = tScaled / det
  target.set(ox + dx * t, oy + dy * t, oz + dz * t)
  return true
}
function surface(
  index: SpatialIndex,
  o: SpatialObject,
  point: Vector3,
  distance: number,
  faceIndex: number,
) {
  const info = geometryInfo(o.geometry),
    {g, p: position, indices, positions, order} = info
  const offset = faceIndex * 3
  let ia: number, ib: number, ic: number
  let iax: number, iay: number, iaz: number
  let ibx: number, iby: number, ibz: number
  let icx: number, icy: number, icz: number
  if (positions && (!indices || order)) {
    ia = order ? order[offset] : offset
    ib = order ? order[offset + 1] : offset + 1
    ic = order ? order[offset + 2] : offset + 2
    const a = ia * 3,
      b = ib * 3,
      c = ic * 3
    iax = positions[a]
    iay = positions[a + 1]
    iaz = positions[a + 2]
    ibx = positions[b]
    iby = positions[b + 1]
    ibz = positions[b + 2]
    icx = positions[c]
    icy = positions[c + 1]
    icz = positions[c + 2]
  } else {
    ia = indices ? indices.getX(offset) : offset
    ib = indices ? indices.getX(offset + 1) : offset + 1
    ic = indices ? indices.getX(offset + 2) : offset + 2
    iax = position.getX(ia)
    iay = position.getY(ia)
    iaz = position.getZ(ia)
    ibx = position.getX(ib)
    iby = position.getY(ib)
    ibz = position.getZ(ib)
    icx = position.getX(ic)
    icy = position.getY(ic)
    icz = position.getZ(ic)
  }
  const e = o.world.elements
  const ax = e[0] * iax + e[4] * iay + e[8] * iaz + e[12]
  const ay = e[1] * iax + e[5] * iay + e[9] * iaz + e[13]
  const az = e[2] * iax + e[6] * iay + e[10] * iaz + e[14]
  const bx = e[0] * ibx + e[4] * iby + e[8] * ibz + e[12]
  const by = e[1] * ibx + e[5] * iby + e[9] * ibz + e[13]
  const bz = e[2] * ibx + e[6] * iby + e[10] * ibz + e[14]
  const cx = e[0] * icx + e[4] * icy + e[8] * icz + e[12]
  const cy = e[1] * icx + e[5] * icy + e[9] * icz + e[13]
  const cz = e[2] * icx + e[6] * icy + e[10] * icz + e[14]
  let nx = (cy - by) * (az - bz) - (cz - bz) * (ay - by)
  let ny = (cz - bz) * (ax - bx) - (cx - bx) * (az - bz)
  let nz = (cx - bx) * (ay - by) - (cy - by) * (ax - bx)
  const normalLengthSq = nx * nx + ny * ny + nz * nz
  if (normalLengthSq > 0) {
    const inverse = 1 / Math.sqrt(normalLengthSq)
    nx *= inverse
    ny *= inverse
    nz *= inverse
  } else nx = ny = nz = 0
  const v0x = cx - ax,
    v0y = cy - ay,
    v0z = cz - az
  const v1x = bx - ax,
    v1y = by - ay,
    v1z = bz - az
  const v2x = point.x - ax,
    v2y = point.y - ay,
    v2z = point.z - az
  const dot00 = v0x * v0x + v0y * v0y + v0z * v0z
  const dot01 = v0x * v1x + v0y * v1y + v0z * v1z
  const dot02 = v0x * v2x + v0y * v2y + v0z * v2z
  const dot11 = v1x * v1x + v1y * v1y + v1z * v1z
  const dot12 = v1x * v2x + v1y * v2y + v1z * v2z
  const denominator = dot00 * dot11 - dot01 * dot01
  let barycentric: Vector3 | null = null
  if (denominator !== 0) {
    const inverse = 1 / denominator
    const u = (dot11 * dot02 - dot01 * dot12) * inverse
    const v = (dot00 * dot12 - dot01 * dot02) * inverse
    barycentric = new Vector3(1 - u - v, v, u)
  }
  const uvAttribute = g.attributes.uv
  const uv =
    uvAttribute && barycentric
      ? new Vector2(
          uvAttribute.getX(ia) * barycentric.x +
            uvAttribute.getX(ib) * barycentric.y +
            uvAttribute.getX(ic) * barycentric.z,
          uvAttribute.getY(ia) * barycentric.x +
            uvAttribute.getY(ib) * barycentric.y +
            uvAttribute.getY(ic) * barycentric.z,
        )
      : undefined
  return {
    objectId: o.id,
    instanceId: o.instanceId,
    geometryId: o.geometryId,
    geometryVersion: o.geometryVersion,
    transformVersion: o.transformVersion,
    sceneVersion: index.sceneVersion,
    time: index.time,
    point,
    normal: new Vector3(nx, ny, nz),
    faceIndex,
    modelingFace: g.userData.triangleToFace?.[faceIndex] as number | undefined,
    distance,
    barycentric,
    uv,
    precision: 'triangle' as const,
  }
}

function boundsOfTarget(
  target: SpatialTarget,
  space: 'world' | 'local' = 'world',
): ReturnType<typeof boundsOf> {
  if (target.direct) return boundsOf(target.direct, space)
  const box = new Box3()
  if (space === 'local') {
    check(target.node, 'OBJECT_NOT_FOUND', '组合对象缺少变换节点', target.id)
    const inverse = target.node.world.clone().invert()
    for (const object of target.objects) {
      const relative = inverse.clone().multiply(object.world)
      box.union(object.geometry.boundingBox!.clone().applyMatrix4(relative))
    }
  } else {
    for (const object of target.objects) box.union(object.bounds)
  }
  check(!box.isEmpty(), 'INVALID_GEOMETRY', '对象包围盒为空', target.id)
  const center = box.getCenter(new Vector3())
  const half = box.getSize(new Vector3()).multiplyScalar(0.5)
  return {
    aabb: box,
    obb: new OBB().fromBox3(box),
    sphere: new Sphere(center, half.length()),
    conservative: true,
  }
}

function mappedSurface(
  index: SpatialIndex,
  target: SpatialTarget,
  object: SpatialObject,
  point: Vector3,
  distance: number,
  faceIndex: number,
): ReturnType<typeof surface> & {memberId?: string} {
  const hit = surface(index, object, point, distance, faceIndex)
  return object.id === target.id
    ? hit
    : {...hit, objectId: target.id, memberId: object.id}
}

export function createSpatialQuery(index: SpatialIndex) {
  const inverse = new WeakMap<SpatialObject, SpatialObject['world']>()
  const resolveTarget = createSpatialTargetResolver(index).resolve
  function batch(rays: readonly Ray[], options: QueryOptions) {
    const tick = budget(options),
      accept = filter(options)
    tick(0, rays.length * 8)
    const r = new Ray(),
      local = new Ray(),
      point = new Vector3()
    const v0 = new Vector3(),
      v1 = new Vector3(),
      v2 = new Vector3()
    let winner: SpatialObject | undefined,
      current: SpatialObject | undefined,
      currentWorld: ArrayLike<number> | undefined,
      face = -1,
      maxSq = Infinity,
      bestDistance = 0,
      bestD2 = Infinity,
      bestX = 0,
      bestY = 0,
      bestZ = 0
    const limit = {max: Infinity}
    let lox = 0,
      loy = 0,
      loz = 0,
      ldx = 0,
      ldy = 0,
      ldz = 1
    function record(i: number) {
      const e = currentWorld!
      const wx = e[0] * point.x + e[4] * point.y + e[8] * point.z + e[12]
      const wy = e[1] * point.x + e[5] * point.y + e[9] * point.z + e[13]
      const wz = e[2] * point.x + e[6] * point.y + e[10] * point.z + e[14]
      const dx = wx - r.origin.x,
        dy = wy - r.origin.y,
        dz = wz - r.origin.z
      const distanceSq = dx * dx + dy * dy + dz * dz
      if (
        !Number.isFinite(distanceSq) ||
        distanceSq > maxSq ||
        (distanceSq === maxSq &&
          winner &&
          (current!.id > winner.id || (current!.id === winner.id && i >= face)))
      )
        return
      if (distanceSq !== bestD2) {
        bestDistance = Math.sqrt(distanceSq)
        bestD2 = distanceSq
      }
      limit.max = bestDistance
      maxSq = distanceSq
      winner = current
      face = i
      bestX = wx
      bestY = wy
      bestZ = wz
    }
    function visit(o: SpatialObject) {
      if (!accept(o)) return
      chargeCandidates(options, 1)
      let matrix = inverse.get(o)
      if (!matrix) {
        tick(0, 192)
        matrix = o.world.clone().invert()
        if (Object.isFrozen(o.world.elements)) inverse.set(o, matrix)
      }
      const e = matrix.elements
      const ox = r.origin.x,
        oy = r.origin.y,
        oz = r.origin.z
      const dx = r.direction.x,
        dy = r.direction.y,
        dz = r.direction.z
      lox = e[0] * ox + e[4] * oy + e[8] * oz + e[12]
      loy = e[1] * ox + e[5] * oy + e[9] * oz + e[13]
      loz = e[2] * ox + e[6] * oy + e[10] * oz + e[14]
      ldx = e[0] * dx + e[4] * dy + e[8] * dz
      ldy = e[1] * dx + e[5] * dy + e[9] * dz
      ldz = e[2] * dx + e[6] * dy + e[10] * dz
      const inverseLength = 1 / Math.sqrt(ldx * ldx + ldy * ldy + ldz * ldz)
      ldx *= inverseLength
      ldy *= inverseLength
      ldz *= inverseLength
      current = o
      currentWorld = o.world.elements
      const {p, indices, count, start, end, positions, order} = geometryInfo(
        o.geometry,
      )
      if (count <= 96) {
        tick(count / 3)
        if (positions && (!indices || order)) {
          for (let j = start; j < end; j += 3) {
            const ia = (order ? order[j] : j) * 3
            const ib = (order ? order[j + 1] : j + 1) * 3
            const ic = (order ? order[j + 2] : j + 2) * 3
            if (
              intersectTriangle(
                lox,
                loy,
                loz,
                ldx,
                ldy,
                ldz,
                positions[ia],
                positions[ia + 1],
                positions[ia + 2],
                positions[ib],
                positions[ib + 1],
                positions[ib + 2],
                positions[ic],
                positions[ic + 1],
                positions[ic + 2],
                point,
              )
            )
              record(j / 3)
          }
        } else {
          local.origin.set(lox, loy, loz)
          local.direction.set(ldx, ldy, ldz)
          for (let j = start; j < end; j += 3) {
            v0.fromBufferAttribute(p, indices ? indices.getX(j) : j)
            v1.fromBufferAttribute(p, indices ? indices.getX(j + 1) : j + 1)
            v2.fromBufferAttribute(p, indices ? indices.getX(j + 2) : j + 2)
            if (local.intersectTriangle(v0, v1, v2, false, point)) record(j / 3)
          }
        }
      } else {
        local.origin.set(lox, loy, loz)
        local.direction.set(ldx, ldy, ldz)
        traverseSafely((guard) => {
          treeFor(o.geometry, tick).shapecast({
            intersectsBounds: (box) => local.intersectsBox(box),
            intersectsTriangle: (t, i) =>
              guard(() => {
                tick(1)
                if (local.intersectTriangle(t.a, t.b, t.c, false, point))
                  record(i)
                return false
              }),
          })
        })
      }
    }
    return rays.map((ray) => {
      tick(0)
      vector(ray.origin)
      check(
        vector(ray.direction).lengthSq() > 0,
        'INVALID_INPUT',
        '射线方向为零',
      )
      r.copy(ray)
      r.direction.normalize()
      const max = options.maxDistance ?? Infinity
      maxSq = max === Infinity ? Infinity : max * max
      limit.max = max
      winner = undefined
      current = undefined
      currentWorld = undefined
      face = -1
      bestD2 = Infinity
      bestDistance = 0
      visitSpatialRay(index, r.origin, r.direction, limit, visit)
      if (!winner) return null
      tick(0, 512)
      return surface(
        index,
        winner,
        new Vector3(bestX, bestY, bestZ),
        bestDistance,
        face,
      )
    })
  }
  function cast(
    ray: Ray,
    options: QueryOptions,
    tick: ReturnType<typeof budget>,
    accept: ReturnType<typeof filter>,
  ) {
    tick(0)
    vector(ray.origin)
    check(vector(ray.direction).lengthSq() > 0, 'INVALID_INPUT', '射线方向为零')
    const hits: ReturnType<typeof surface>[] = []
    const r = ray.clone()
    r.direction.normalize()
    let max = options.maxDistance ?? Infinity
    index.visit(
      (box) =>
        r.intersectsBox(box) &&
        (max === Infinity || box.distanceToPoint(r.origin) <= max),
      (o) => {
        if (!accept(o)) return
        chargeCandidates(options, 1)
        const count =
          (o.geometry.index ?? o.geometry.attributes.position).count / 3
        let matrix = inverse.get(o)
        if (!matrix) {
          matrix = o.world.clone().invert()
          if (Object.isFrozen(o.world.elements)) inverse.set(o, matrix)
        }
        const local = r.clone().applyMatrix4(matrix)
        const first = options.limit === 1
        function record(position: Vector3, face: number) {
          const point = position.applyMatrix4(o.world)
          const distance = point.distanceTo(r.origin)
          if (distance <= max) {
            hits.push(surface(index, o, point, distance, face))
            if (first) max = distance
            if (options.limit && hits.length >= 2 * options.limit) {
              hits.sort(compare)
              hits.length = options.limit
              max = hits[hits.length - 1].distance
            }
            check(hits.length <= 100000, 'BUDGET_EXCEEDED', '射线命中数量超限')
          }
        }
        if (
          (count > 128 && index.objects.length > 1) ||
          options.maxTriangles !== undefined
        ) {
          const point = new Vector3()
          traverseSafely((guard) => {
            treeFor(o.geometry, tick).shapecast({
              boundsTraverseOrder: (b) => b.distanceToPoint(local.origin),
              intersectsBounds: (b) =>
                local.intersectsBox(b) &&
                (!Number.isFinite(max) ||
                  b.clone().applyMatrix4(o.world).distanceToPoint(r.origin) <=
                    max),
              intersectsTriangle: (t, i) =>
                guard(() => {
                  tick(1)
                  if (local.intersectTriangle(t.a, t.b, t.c, false, point))
                    record(point.clone(), i)
                  return false
                }),
            })
          })
        } else {
          tick(count)
          const intersections = first
            ? [treeFor(o.geometry, tick).raycastFirst(local, DoubleSide)]
            : treeFor(o.geometry, tick).raycast(local, DoubleSide)
          for (const h of intersections)
            if (h?.faceIndex != null) record(h.point, h.faceIndex)
        }
      },
    )
    return hits.sort(compare).slice(0, options.limit)
  }
  function raycastAll(ray: Ray, options: QueryOptions = {}) {
    options = scopedBudget(options)
    return cast(ray, options, budget(options), filter(options))
  }
  function raycast(r: Ray, options: QueryOptions = {}) {
    return raycastAll(r, {...options, limit: 1})[0] ?? null
  }
  function closestPoint(id: string, p: Vector3, options: Budget = {}) {
    const target = resolveTarget(id)
    if (target.direct) {
      const o = target.direct
      const {point, faceIndex, distance} = nearestSurface(o, p, options)
      return mappedSurface(index, target, o, point, distance, faceIndex)
    }
    const scoped = scopedBudget(options)
    const tick = budget(scoped)
    tick(0)
    let best:
      | {
          object: SpatialObject
          point: Vector3
          distance: number
          faceIndex: number
        }
      | undefined
    for (const object of target.objects) {
      const hit = nearestSurface(object, p, scoped, tick)
      if (
        !best ||
        hit.distance < best.distance ||
        (hit.distance === best.distance &&
          (object.id < best.object.id ||
            (object.id === best.object.id && hit.faceIndex < best.faceIndex)))
      )
        best = {object, ...hit}
    }
    check(best, 'INVALID_GEOMETRY', '组合对象没有有效表面', id)
    return mappedSurface(
      index,
      target,
      best!.object,
      best!.point,
      best!.distance,
      best!.faceIndex,
    )
  }
  function nearestObjects(p: Vector3, options: QueryOptions = {}) {
    vector(p)
    options = scopedBudget(options)
    const accept = filter(options),
      tick = budget(options)
    tick(0)
    let max = options.maxDistance ?? Infinity
    const hits: ReturnType<typeof surface>[] = []
    const lower = (box: Box3) => box.distanceToPoint(p)
    const k = options.limit
    index.visit(
      (b) => lower(b) <= max,
      (o) => {
        if (!accept(o)) return
        chargeCandidates(options, 1)
        const {point, distance, faceIndex} = nearestSurface(o, p, options, tick)
        if (distance > max) return
        hits.push(surface(index, o, point, distance, faceIndex))
        if (k && (hits.length === k || hits.length >= 2 * k)) {
          hits.sort(compare)
          hits.length = k
          max = hits[k - 1].distance
        }
      },
      k ? lower : undefined,
    )
    return hits.sort(compare).slice(0, k)
  }
  function queryBox(box: Box3, options: QueryOptions = {}) {
    const tick = budget(options),
      accept = filter(options)
    tick(0)
    const found = index.search(box)
    chargeCandidates(options, found.length)
    const results = found.filter(accept).slice(0, options.limit)
    tick(0)
    return results
  }
  function querySphere(s: Sphere, options: QueryOptions = {}) {
    check(
      Number.isFinite(s.radius) && s.radius >= 0,
      'INVALID_INPUT',
      '半径无效',
    )
    filter(options)
    vector(s.center)
    return queryBox(s.getBoundingBox(new Box3()), {
      ...options,
      limit: undefined,
    })
      .filter((o) => o.bounds.intersectsSphere(s))
      .slice(0, options.limit)
  }
  function getCombinedBounds(ids: readonly string[]) {
    check(
      ids.length > 0 && ids.length <= 100000,
      ids.length > 0 ? 'BUDGET_EXCEEDED' : 'INVALID_INPUT',
      ids.length > 0 ? '对象数量超限' : '空集合',
    )
    const box = new Box3()
    for (const id of new Set(ids))
      for (const object of resolveTarget(id).objects) box.union(object.bounds)
    return box
  }

  function containsLeaf(
    outer: SpatialObject,
    inner: SpatialObject,
    options: Budget,
  ): boolean | null {
    const scoped = scopedBudget(options)
    const tick = budget(scoped)
    tick(0)
    if (!outer.bounds.intersectsBox(inner.bounds)) return false
    if (meshTopology(outer, tick, scoped).state !== 'CLOSED') return null
    if (outer.world.equals(inner.world) && outer.geometry === inner.geometry)
      return true
    const result = collideMeshPair(outer, inner, tick, scoped)
    if (result.state === 'UNKNOWN') return null
    if (result.state === 'SEPARATED') return false
    const classify = pointClassifier(
      outer,
      tolerance(outer.bounds, inner.bounds),
      tick,
      scoped,
    )
    const p = inner.geometry.attributes.position,
      v = new Vector3()
    let boundaryOnly = true
    for (let i = 0; i < p.count; i++) {
      tick(1)
      const membership = classify(
        v.fromBufferAttribute(p, i).applyMatrix4(inner.world),
      )
      if (membership === 'unknown') return null
      if (membership === 'outside') return false
      if (membership === 'inside') boundaryOnly = false
    }
    if (result.state === 'INTERSECTING') {
      if (!boundaryOnly) return false
      const same = (x: ArrayLike<number>, y: ArrayLike<number>) => {
        if (x.length !== y.length) return false
        for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false
        return true
      }
      return outer.world.equals(inner.world) &&
        same(p.array, outer.geometry.attributes.position.array) &&
        same(
          inner.geometry.index?.array ?? [],
          outer.geometry.index?.array ?? [],
        )
        ? true
        : null
    }
    return true
  }

  function containsTarget(
    outer: SpatialTarget,
    inner: SpatialObject,
    options: Budget,
  ): boolean | null {
    if (outer.objects.length === 1)
      return containsLeaf(outer.objects[0], inner, options)
    for (const member of outer.objects) {
      const contained = containsLeaf(member, inner, options)
      if (contained === true) return true
    }
    const position = inner.geometry.attributes.position
    const vertex = new Vector3()
    for (let i = 0; i < position.count; i++) {
      if ((i & 1023) === 0) budget(options)(0)
      vertex.fromBufferAttribute(position, i).applyMatrix4(inner.world)
      let covered = false
      let vertexUnknown = false
      for (const member of outer.objects) {
        const contained = containsMeshPoint(member, vertex, options)
        if (contained === true) {
          covered = true
          break
        }
        if (contained === null) vertexUnknown = true
      }
      if (!covered) {
        if (!vertexUnknown) return false
      }
    }
    return null
  }

  return {
    getBounds: (id: string) => boundsOfTarget(resolveTarget(id), 'local'),
    getWorldBounds: (id: string) => boundsOfTarget(resolveTarget(id)),
    getCombinedBounds,
    raycast,
    raycastAll,
    raycastBatch(rays: readonly Ray[], options: QueryOptions = {}) {
      check(rays.length <= 100000, 'BUDGET_EXCEEDED', '批量射线超限')
      return batch(rays, scopedBudget(options))
    },
    closestPoint,
    nearestObjects,
    nearestObject: (p: Vector3, options: QueryOptions = {}) =>
      nearestObjects(p, {...options, limit: 1})[0] ?? null,
    distanceBetween(a: string, b: string, options: Budget = {}) {
      const first = resolveTarget(a)
      const second = resolveTarget(b)
      if (first.direct && second.direct)
        return meshDistance(first.direct, second.direct, options)
      const scoped = scopedBudget(options)
      const tick = budget(scoped)
      tick(0)
      let best: ReturnType<typeof meshDistance> | undefined
      for (const left of first.objects)
        for (const right of second.objects) {
          const result = meshDistance(left, right, scoped, tick)
          if (!best || result.distance < best.distance) best = result
          if (best.distance === 0) return best
        }
      check(
        best && Number.isFinite(best.distance),
        'INVALID_GEOMETRY',
        '对象对没有有效表面',
        a,
      )
      return best!
    },
    distanceToSurface: (id: string, p: Vector3, options: Budget = {}) =>
      closestPoint(id, p, options).distance,
    queryBox,
    querySphere,
    queryRadius: (p: Vector3, r: number, options: QueryOptions = {}) =>
      querySphere(new Sphere(p, r), options),
    findObjectsInRegion: queryBox,
    findObjectsInDirection(
      origin: Vector3,
      direction: Vector3,
      options: QueryOptions = {},
    ) {
      filter(options)
      return [
        ...new Set(
          raycastAll(new Ray(origin, direction), {
            ...options,
            limit: undefined,
          }).map((h) => h.objectId),
        ),
      ].slice(0, options.limit)
    },
    intersects(a: string, b: string, options: Budget = {}) {
      const first = resolveTarget(a)
      const second = resolveTarget(b)
      if (first.direct && second.direct) {
        const {state} = collideMeshes(first.direct, second.direct, options)
        return state === 'UNKNOWN' ? null : state !== 'SEPARATED'
      }
      const scoped = scopedBudget(options)
      const tick = budget(scoped)
      tick(0)
      let unknown = false
      for (const left of first.objects)
        for (const right of second.objects) {
          const result = collideMeshes(left, right, scoped)
          if (result.reason === 'BUDGET_EXCEEDED') return null
          if (result.state === 'UNKNOWN') unknown = true
          else if (result.state !== 'SEPARATED') return true
        }
      return unknown ? null : false
    },
    containsPoint(id: string, p: Vector3, options: Budget = {}) {
      const target = resolveTarget(id)
      const point = vector(p)
      if (target.direct) return containsMeshPoint(target.direct, point, options)
      const scoped = scopedBudget(options)
      const tick = budget(scoped)
      tick(0)
      let unknown = false
      for (const object of target.objects) {
        const contained = containsMeshPoint(object, point, scoped)
        if (contained === true) return true
        if (contained === null) unknown = true
      }
      return unknown ? null : false
    },
    containsObject(a: string, b: string, options: Budget = {}) {
      const scoped = scopedBudget(options)
      const outer = resolveTarget(a),
        inner = resolveTarget(b)
      const tick = budget(scoped)
      tick(0)
      let unknown = false
      for (const member of inner.objects) {
        const contained = containsTarget(outer, member, scoped)
        if (contained === false) return false
        if (contained === null) unknown = true
      }
      return unknown ? null : true
    },
  }
}
