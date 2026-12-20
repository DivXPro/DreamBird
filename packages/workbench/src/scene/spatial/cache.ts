import {Box3, BufferGeometry, BufferAttribute, Vector3} from 'three'
import type {Mesh} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {budget, chargeBytes, check, scopedBudget} from './types'
import type {Budget} from './types'
import {backing, geometryView, treeView} from './readonly'
const trees = new WeakMap<
  BufferGeometry,
  {raw: MeshBVH; view: MeshBVH; bytes: number}
>()
const accountTree = new WeakMap<BufferGeometry, (bytes: number) => void>()
let sentinelGeometry: BufferGeometry | undefined
export function releaseBvhBuffers() {
  if (!sentinelGeometry) {
    sentinelGeometry = new BufferGeometry()
    sentinelGeometry.setAttribute(
      'position',
      new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3),
    )
    sentinelGeometry.setIndex([0, 1, 2])
  }
  const options = {indirect: true, setBoundingBox: false}
  new MeshBVH(sentinelGeometry, options)
}
export function treeFor(g: BufferGeometry, tick?: ReturnType<typeof budget>) {
  const prior = trees.get(g)
  if (prior) return prior.view
  tick?.(0, ((g.index ?? g.attributes.position).count / 3) * 68)
  const options = {indirect: true, setBoundingBox: false}
  try {
    const tree = new MeshBVH(backing(g), options)
    tick?.(0)
    return installTree(g, tree)
  } finally {
    releaseBvhBuffers()
  }
}
export function installTree(g: BufferGeometry, raw: MeshBVH) {
  const view = treeView(raw, g)

  const data = MeshBVH.serialize(raw, {cloneBuffers: false})
  const bytes =
    data.roots.reduce((n, b) => n + b.byteLength, 0) +
    (Reflect.get(data, 'indirectBuffer')?.byteLength ?? 0)
  trees.set(g, {raw, view, bytes})
  accountTree.get(g)?.(bytes)
  return view
}
export function indexed(g: BufferGeometry) {
  return trees.has(g)
}
export function geometryBytes(g: BufferGeometry) {
  const raw = backing(g)
  return (
    Object.values(raw.attributes).reduce(
      (sum, a) => sum + a.array.byteLength,
      0,
    ) +
    (raw.index?.array.byteLength ?? 0) +
    (raw.userData.triangleToFace?.byteLength ?? 0)
  )
}
function refit(previous: BufferGeometry, next: BufferGeometry, scope: Budget) {
  const old = backing(previous),
    updated = backing(next)
  const tree = trees.get(previous)?.raw
  if (
    !tree ||
    old.drawRange.start !== updated.drawRange.start ||
    old.drawRange.count !== updated.drawRange.count
  )
    return false
  const a = old.attributes.position.array,
    b = updated.attributes.position.array
  if (
    a.length !== b.length ||
    !(a instanceof Float32Array) ||
    !(b instanceof Float32Array)
  )
    return false
  const x = old.index?.array,
    y = updated.index?.array
  if (x?.length !== y?.length) return false
  if (x && y) for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false
  const region = new Box3(),
    p = new Vector3()
  for (let i = 0; i < a.length; i += 3)
    if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2])
      region.expandByPoint(p.fromArray(a, i))
  const serialized = MeshBVH.serialize(tree, {cloneBuffers: false})
  const indices = Reflect.get(serialized, 'indirectBuffer') as
    | Uint16Array
    | Uint32Array
  chargeBytes(
    scope,
    serialized.roots.reduce((sum, r) => sum + r.byteLength, indices.byteLength),
  )
  const data = {
    ...serialized,
    roots: serialized.roots.map((r) => r.slice(0)),
    indirectBuffer: indices.slice(),
  }
  const nextTree = MeshBVH.deserialize(data, updated, {setIndex: false})
  if (!region.isEmpty() && region.containsBox(old.boundingBox!)) {
    nextTree.refit()
  } else if (!region.isEmpty()) {
    const dirty = new Set<number>()
    tree.shapecast({
      intersectsBounds: (box, _leaf, _score, _depth, node) => {
        if (!box.intersectsBox(region)) return false
        dirty.add(node)
        return true
      },
      intersectsRange: () => false,
    })
    nextTree.refit(dirty)
  }
  installTree(next, nextTree)
  return true
}
const attrIds = new WeakMap<object, number>()
const revisions = new WeakMap<BufferGeometry, number>()
let seq = 0
export function signature(g: BufferGeometry) {
  return (
    [
      g.attributes.position,
      g.index,
      g.attributes.uv,
      g.attributes.uv1,
      g.attributes.uv2,
      g.attributes.uv3,
      g.attributes.skinIndex,
      g.attributes.skinWeight,
      ...(g.morphAttributes.position ?? []),
    ]
      .map((a) => {
        if (!a) return '-'
        if (!attrIds.has(a)) attrIds.set(a, ++seq)
        return [
          attrIds.get(a),
          a.count,
          'data' in a ? a.data.version : a.version,
        ].join('.')
      })
      .join('/') +
    JSON.stringify([
      g.groups,
      g.drawRange,
      g.morphTargetsRelative,
      revisions.get(g) ?? 0,
    ])
  )
}
function copy(g: BufferGeometry, pose: Mesh | undefined, scope: Budget) {
  const p = g.attributes.position,
    n = g.index?.count ?? p?.count
  check(
    p && p.itemSize === 3 && n > 0 && n % 3 === 0,
    'INVALID_GEOMETRY',
    '顶点或三角形数量无效',
  )
  check(n <= 15000000 && p.count <= 15000000, 'BUDGET_EXCEEDED', '单个网格超限')
  const {start, count} = g.drawRange
  check(
    Number.isSafeInteger(start) &&
      start >= 0 &&
      start % 3 === 0 &&
      start < n &&
      (count === Infinity ||
        (Number.isSafeInteger(count) && count > 0 && count % 3 === 0)),
    'INVALID_GEOMETRY',
    '三角形绘制范围无效',
  )
  for (const a of g.morphAttributes.position ?? [])
    check(
      a.itemSize === 3 && a.count === p.count,
      'INVALID_GEOMETRY',
      '变形顶点数量无效',
    )
  const tick = budget(scope)
  tick(n / 3)
  const uvBytes = ['uv', 'uv1', 'uv2', 'uv3'].reduce(
    (sum, k) => sum + (g.attributes[k]?.array.byteLength ?? 0),
    0,
  )
  chargeBytes(
    scope,
    p.count * 3 * (p.array instanceof Float64Array ? 8 : 4) +
      (g.index?.array.byteLength ?? 0) +
      uvBytes +
      (g.userData.triangleToFace?.byteLength ?? 0),
  )
  const out = new BufferGeometry()
  const points = new BufferAttribute(
    p.array instanceof Float64Array
      ? new Float64Array(p.count * 3)
      : new Float32Array(p.count * 3),
    3,
  )
  const v = new Vector3()
  for (let i = 0; i < p.count; i++) {
    if ((i & 16383) === 0) tick(0)
    if (pose) pose.getVertexPosition(i, v)
    else v.fromBufferAttribute(p, i)
    check(
      Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z),
      'INVALID_GEOMETRY',
      '顶点非有限',
    )
    points.setXYZ(i, v.x, v.y, v.z)
  }
  out.setAttribute('position', points)
  if (g.index) {
    check(
      g.index.itemSize === 1 && !g.index.normalized,
      'INVALID_GEOMETRY',
      '索引格式无效',
    )
    for (let i = 0; i < n; i++) {
      const k = g.index.getX(i)
      check(
        Number.isInteger(k) && k >= 0 && k < p.count,
        'INVALID_GEOMETRY',
        '索引越界',
      )
    }
    out.setIndex(g.index.clone())
  }
  const xyz = points.array,
    indices = out.index?.array
  let degenerate = 0
  for (let i = 0; i < n; i += 3) {
    if ((i & 16383) === 0) tick(0)
    const a = 3 * (indices?.[i] ?? i),
      b = 3 * (indices?.[i + 1] ?? i + 1),
      c = 3 * (indices?.[i + 2] ?? i + 2)
    const x = xyz[b] - xyz[a],
      y = xyz[b + 1] - xyz[a + 1],
      z = xyz[b + 2] - xyz[a + 2]
    const u = xyz[c] - xyz[a],
      v = xyz[c + 1] - xyz[a + 1],
      w = xyz[c + 2] - xyz[a + 2]
    if (y * w === z * v && z * u === x * w && x * v === y * u) degenerate++
  }
  if (degenerate) out.userData.degenerate = degenerate
  check(out.userData.degenerate !== n / 3, 'INVALID_GEOMETRY', '所有三角形退化')
  for (const key of ['uv', 'uv1', 'uv2', 'uv3'])
    if (g.attributes[key]) {
      const uv = g.attributes[key]
      check(
        uv.itemSize === 2 && uv.count === p.count,
        'INVALID_GEOMETRY',
        '纹理坐标格式错误',
      )
      for (let i = 0; i < uv.count; i++)
        check(
          Number.isFinite(uv.getX(i)) && Number.isFinite(uv.getY(i)),
          'INVALID_GEOMETRY',
          '纹理坐标无效',
        )
      out.setAttribute(key, uv.clone())
    }
  out.setDrawRange(g.drawRange.start, g.drawRange.count)
  if (g.userData.triangleToFace instanceof Uint32Array)
    out.userData.triangleToFace = g.userData.triangleToFace.slice()
  out.groups = g.groups.map((x) => ({...x}))
  out.computeBoundingBox()
  tick(0)
  return geometryView(out)
}
export function createGeometryCache(
  capacity = 128,
  maxBytes = 256 * 1024 * 1024,
) {
  check(
    Number.isSafeInteger(capacity) &&
      capacity > 0 &&
      capacity <= 10000 &&
      Number.isSafeInteger(maxBytes) &&
      maxBytes > 0 &&
      maxBytes <= 4294967296,
    'INVALID_INPUT',
    '缓存容量无效',
  )
  const entries = new Map<
    BufferGeometry,
    {key: string; geometry: BufferGeometry; bytes: number; treeBytes: number}
  >()
  let hits = 0,
    misses = 0,
    bytes = 0,
    evictions = 0,
    refits = 0,
    disposed = false
  function remove(g: BufferGeometry) {
    const entry = entries.get(g)
    if (!entry) return false
    accountTree.delete(entry.geometry)
    bytes -= entry.bytes + entry.treeBytes
    return entries.delete(g)
  }
  function trim() {
    let removed = false
    while (entries.size > capacity || bytes > maxBytes) {
      remove(entries.keys().next().value!)
      evictions++
      removed = true
    }
    if (removed) releaseBvhBuffers()
  }
  return {
    read(
      source: BufferGeometry,
      key: string,
      pose?: Mesh,
      options: Budget = {},
    ) {
      check(!disposed, 'DISPOSED', '几何缓存已释放')
      const scope = scopedBudget(options)
      const prev = entries.get(source)
      if (!pose && prev?.key === key) {
        entries.delete(source)
        entries.set(source, prev)
        hits++
        return prev.geometry
      }
      misses++
      const geometry = copy(source, pose, scope)
      if (!pose) {
        const entry = {
          key,
          geometry,
          bytes: geometryBytes(geometry),
          treeBytes: 0,
        }
        if (prev && refit(prev.geometry, geometry, scope)) refits++
        budget(scope)(0)
        remove(source)
        if (prev) releaseBvhBuffers()
        entries.set(source, entry)
        bytes += entry.bytes
        accountTree.set(geometry, (size) => {
          bytes += size - entry.treeBytes
          entry.treeBytes = size
          trim()
        })
        const built = trees.get(geometry)
        if (built) accountTree.get(geometry)!(built.bytes)
        trim()
      }
      return geometry
    },
    stats: () => ({
      hits,
      misses,
      size: entries.size,
      capacity,
      disposed,
      bytes,
      maxBytes,
      evictions,
      refits,
    }),
    invalidate(g: BufferGeometry) {
      check(!disposed, 'DISPOSED', '几何缓存已释放')
      revisions.set(g, (revisions.get(g) ?? 0) + 1)
      const removed = remove(g)
      if (removed) releaseBvhBuffers()
      return removed
    },
    dispose() {
      disposed = true
      const hadEntries = entries.size > 0
      for (const g of entries.keys()) remove(g)
      if (hadEntries) releaseBvhBuffers()
    },
  }
}
