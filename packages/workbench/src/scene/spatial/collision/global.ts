import {Vector3} from 'three'
import {chargeCandidates} from '../types'
import type {Budget, SpatialObject, budget} from '../types'
import {translated} from '../geometry'
import {meshTopology} from './topology'
import {tolerance, unknown} from './result'
import type {CollisionResult} from './result'
import {
  boundsOfSegment,
  boundsOfTriangle,
  buildBoxTree,
  segmentDistanceSq,
  visitBoxTree,
} from './proximity'
import type {Bounds, BoxEntry, BoxNode} from './proximity'

type Plane = {n: Vector3; d: number}
type Face = {
  a: Vector3
  b: Vector3
  c: Vector3
  n: Vector3
  box: Bounds
}
type Edge = {
  a: Vector3
  b: Vector3
  v: Vector3
  n: Vector3
  box: Bounds
}
type TreeSlot<T> = {
  entries?: BoxEntry<T>[]
  tree?: BoxNode<T>
}
type FeatureSet = {
  points: Vector3[]
  faces: Face[]
  edges: Edge[]
  faceTree: TreeSlot<Face>
  edgeTree: TreeSlot<Edge>
}
type Tick = ReturnType<typeof budget>

const featureCache = new WeakMap<
  SpatialObject,
  {geometryVersion: string; transformVersion: string; data: FeatureSet}
>()
const featureCacheFaces = 20000

function features(o: SpatialObject, tick: Tick, scope: Budget) {
  const cached = featureCache.get(o)
  if (
    cached &&
    cached.geometryVersion === o.geometryVersion &&
    cached.transformVersion === o.transformVersion
  )
    return cached.data
  const data = meshTopology(o, tick, scope)
  if (data.state !== 'CLOSED') return
  tick(0, data.vertices.length * 96 + data.faces.length * 720)
  const e = o.world.elements
  const points = data.vertices.map(
    (p) =>
      new Vector3(
        e[0] * p.x + e[4] * p.y + e[8] * p.z + e[12],
        e[1] * p.x + e[5] * p.y + e[9] * p.z + e[13],
        e[2] * p.x + e[6] * p.y + e[10] * p.z + e[14],
      ),
  )
  const faces: Face[] = []
  const edges = new Map<number, Edge>()
  const edgeStride = points.length
  for (const f of data.faces) {
    if (!f) continue
    tick(1)
    const a = points[f[0]],
      b = points[f[1]],
      c = points[f[2]]
    const abx = b.x - a.x,
      aby = b.y - a.y,
      abz = b.z - a.z
    const acx = c.x - a.x,
      acy = c.y - a.y,
      acz = c.z - a.z
    const crossX = aby * acz - abz * acy
    const crossY = abz * acx - abx * acz
    const crossZ = abx * acy - aby * acx
    const lengthSq = crossX * crossX + crossY * crossY + crossZ * crossZ
    if (!lengthSq || !Number.isFinite(lengthSq)) return
    const inverse = 1 / Math.sqrt(lengthSq)
    const nx = crossX * inverse,
      ny = crossY * inverse,
      nz = crossZ * inverse
    const n = new Vector3(nx, ny, nz)
    faces.push({
      a,
      b,
      c,
      n,
      box: boundsOfTriangle(a, b, c),
    })
    for (let i = 0; i < 3; i++) {
      const j = f[i],
        k = f[(i + 1) % 3],
        key = Math.min(j, k) * edgeStride + Math.max(j, k)
      const old = edges.get(key)
      if (!old)
        edges.set(key, {
          a: points[j],
          b: points[k],
          v: new Vector3().subVectors(points[k], points[j]),
          n,
          box: boundsOfSegment(points[j], points[k]),
        })
      else {
        const x = old.n.y * nz - old.n.z * ny
        const y = old.n.z * nx - old.n.x * nz
        const z = old.n.x * ny - old.n.y * nx
        if (x * x + y * y + z * z === 0) edges.delete(key)
      }
    }
  }
  const result: FeatureSet = {
    points,
    faces,
    edges: [...edges.values()],
    faceTree: {},
    edgeTree: {},
  }
  if (faces.length <= featureCacheFaces)
    featureCache.set(o, {
      geometryVersion: o.geometryVersion,
      transformVersion: o.transformVersion,
      data: result,
    })
  return result
}

function projectedDelta(n: Vector3, a: Vector3, b: Vector3) {
  return n.x * (a.x - b.x) + n.y * (a.y - b.y) + n.z * (a.z - b.z)
}

function nearPairs<T>(
  a: readonly T[],
  b: readonly T[],
  slotA: TreeSlot<T>,
  slotB: TreeSlot<T>,
  boundsOf: (item: T) => Bounds,
  radiusSq: number,
  tick: Tick,
  visit: (first: T, second: T) => void,
) {
  if (!a.length || !b.length) return
  const useA = a.length <= b.length
  const small = useA ? a : b
  const slot = useA ? slotB : slotA
  tick(0, (useA ? b : a).length * 64)
  slot.entries ??= (useA ? b : a).map((value) => ({
    box: boundsOf(value),
    value,
  }))
  const entries = slot.entries
  slot.tree ??= buildBoxTree(entries)
  const tree = slot.tree
  let visited = 0
  for (const item of small)
    visitBoxTree(
      tree,
      boundsOf(item),
      radiusSq,
      (other) => {
        tick(1)
        if (useA) visit(item, other)
        else visit(other, item)
      },
      () => {
        if ((++visited & 31) === 0) tick(0)
      },
    )
}

// 平移空间的接触面来自顶点与面或两条棱。相距超过候选半径的特征不可能参与最短接触。
export function globalSeparation(
  a: SpatialObject,
  b: SpatialObject,
  initial: CollisionResult,
  scope: Budget,
  tick: Tick,
  measure: (other: SpatialObject, verify?: boolean) => CollisionResult,
): CollisionResult {
  if (
    initial.method === 'convex-sat' ||
    !['INTERSECTING', 'CONTAINED'].includes(initial.state)
  )
    return initial
  const fail = () => unknown(a.id, b.id, 'NUMERIC_UNCERTAINTY')
  if (!initial.depth) return fail()
  const candidate = translated(b, 0, 0, 0)
  const baseWorld = b.world.elements
  const baseMin = b.bounds.min
  const baseMax = b.bounds.max
  const eps = tolerance(a.bounds, b.bounds)
  let radius = initial.depth + eps * 4
  let radiusSq = radius * radius
  const A = features(a, tick, scope),
    B = features(b, tick, scope)
  if (!A || !B) return fail()
  const planes: Plane[] = []
  const seen = new Set<string>()
  function add(n: Vector3, d: number) {
    tick(1)
    if (Math.abs(d) > radius) return
    if (d < 0) {
      n = new Vector3(-n.x, -n.y, -n.z)
      d = -d
    }
    const key = n.x + ',' + n.y + ',' + n.z + ',' + d
    if (seen.has(key)) return
    tick(0, 384)
    seen.add(key)
    planes.push({n, d})
  }
  nearPairs(
    A.faces,
    B.faces,
    A.faceTree,
    B.faceTree,
    (face) => face.box,
    radiusSq,
    tick,
    (faceA, faceB) => {
      add(faceA.n, projectedDelta(faceA.n, faceA.a, faceB.a))
      add(faceA.n, projectedDelta(faceA.n, faceA.a, faceB.b))
      add(faceA.n, projectedDelta(faceA.n, faceA.a, faceB.c))
      add(faceB.n, projectedDelta(faceB.n, faceA.a, faceB.a))
      add(faceB.n, projectedDelta(faceB.n, faceA.b, faceB.a))
      add(faceB.n, projectedDelta(faceB.n, faceA.c, faceB.a))
    },
  )
  nearPairs(
    A.edges,
    B.edges,
    A.edgeTree,
    B.edgeTree,
    (edge) => edge.box,
    radiusSq,
    tick,
    (e, f) => {
      if (segmentDistanceSq(e.a, e.b, f.a, f.b) > radiusSq) return
      const x = e.v.y * f.v.z - e.v.z * f.v.y
      const y = e.v.z * f.v.x - e.v.x * f.v.z
      const z = e.v.x * f.v.y - e.v.y * f.v.x
      const lengthSq = x * x + y * y + z * z
      if (!lengthSq || !Number.isFinite(lengthSq)) return
      const inverse = 1 / Math.sqrt(lengthSq)
      const nx = x * inverse,
        ny = y * inverse,
        nz = z * inverse
      const n = new Vector3(nx, ny, nz)
      add(n, nx * (e.a.x - f.a.x) + ny * (e.a.y - f.a.y) + nz * (e.a.z - f.a.z))
    },
  )
  planes.sort((x, y) => x.d - y.d)
  let bestX = 0,
    bestY = 0,
    bestZ = 0,
    hasBest = false
  let uncertain = Infinity
  function positionCandidate(x: number, y: number, z: number) {
    candidate.world.elements[12] = baseWorld[12] + x
    candidate.world.elements[13] = baseWorld[13] + y
    candidate.world.elements[14] = baseWorld[14] + z
    candidate.bounds.min.set(baseMin.x + x, baseMin.y + y, baseMin.z + z)
    candidate.bounds.max.set(baseMax.x + x, baseMax.y + y, baseMax.z + z)
  }
  function probe(x: number, y: number, z: number) {
    if (x === 0 && y === 0 && z === 0) return
    const rSq = x * x + y * y + z * z
    if (!Number.isFinite(rSq) || rSq >= radiusSq) return
    const r = Math.sqrt(rSq)
    chargeCandidates(scope, 1)
    tick(0, 512)
    positionCandidate(x, y, z)
    const result = measure(candidate)
    if (result.state === 'UNKNOWN') {
      uncertain = Math.min(uncertain, r)
      return
    }
    if (result.state === 'TOUCHING' || result.state === 'SEPARATED') {
      bestX = x
      bestY = y
      bestZ = z
      hasBest = true
      radius = r
      radiusSq = rSq
    }
  }
  for (const p of planes) {
    if (p.d >= radius) break
    probe(p.n.x * p.d, p.n.y * p.d, p.n.z * p.d)
  }
  for (let i = 0; i < planes.length; i++) {
    const p = planes[i]
    if (p.d >= radius) break
    for (let j = i + 1; j < planes.length; j++) {
      tick(1)
      const q = planes[j]
      if (q.d >= radius) break
      const lx = p.n.y * q.n.z - p.n.z * q.n.y
      const ly = p.n.z * q.n.x - p.n.x * q.n.z
      const lz = p.n.x * q.n.y - p.n.y * q.n.x
      const length = lx * lx + ly * ly + lz * lz
      if (!length || !Number.isFinite(length)) continue
      const qx = q.n.y * lz - q.n.z * ly
      const qy = q.n.z * lx - q.n.x * lz
      const qz = q.n.x * ly - q.n.y * lx
      const px = ly * p.n.z - lz * p.n.y
      const py = lz * p.n.x - lx * p.n.z
      const pz = lx * p.n.y - ly * p.n.x
      const fx = (p.d * qx + q.d * px) / length
      const fy = (p.d * qy + q.d * py) / length
      const fz = (p.d * qz + q.d * pz) / length
      const footSq = fx * fx + fy * fy + fz * fz
      if (!(footSq < radiusSq)) continue
      probe(fx, fy, fz)
      if (!(footSq < radiusSq)) continue
      for (let k = j + 1; k < planes.length; k++) {
        tick(1)
        const t = planes[k]
        if (t.d >= radius) break
        const det = t.n.x * lx + t.n.y * ly + t.n.z * lz
        if (det !== 0) {
          const s = (t.d - (t.n.x * fx + t.n.y * fy + t.n.z * fz)) / det
          probe(fx + lx * s, fy + ly * s, fz + lz * s)
        }
      }
    }
  }
  tick(0)
  if (!hasBest || uncertain + eps < radius) return fail()
  positionCandidate(bestX, bestY, bestZ)
  const verified = measure(candidate, true)
  if (
    (verified.state !== 'TOUCHING' && verified.state !== 'SEPARATED') ||
    !Number.isFinite(verified.distance) ||
    verified.distance > eps
  )
    return fail()
  const vector = new Vector3(bestX, bestY, bestZ)
  return {
    ...initial,
    method: 'mesh-global',
    precision:
      verified.state === 'TOUCHING' &&
      verified.distance === 0 &&
      verified.precision === 'exact'
        ? 'exact'
        : 'conservative',
    depth: radius,
    normal: vector.clone().normalize(),
    separationVector: vector,
    separationVerified: true,
  }
}
