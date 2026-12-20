import type {Box3, BufferGeometry, Material, Matrix4, Vector3} from 'three'
import type {MeshBVH} from 'three-mesh-bvh'
export class SpatialError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly objectId?: string,
  ) {
    super(message)
    this.name = 'SpatialError'
  }
}
export function check(
  value: unknown,
  code: string,
  detail: string,
  objectId?: string,
): asserts value {
  if (!value) throw new SpatialError(code, detail, objectId)
}
export type SpatialObject = Readonly<{
  id: string
  type: string
  geometryId: string
  instanceId?: number
  parentId?: string
  ancestors: readonly string[]
  geometry: BufferGeometry
  bvh: MeshBVH
  world: Matrix4
  local: Matrix4
  bounds: Box3
  visible: boolean
  materials: readonly Material[]
  bones: ReadonlyMap<string, Vector3>
  materialVersion: string
  geometryVersion: string
  transformVersion: string
}>
export type SpatialNode = Readonly<{
  matrixWorldAutoUpdate: boolean
  id: string
  parentId?: string
  type: string
  visible: boolean
  local: Matrix4
  world: Matrix4
}>
export type SpatialSnapshot = Readonly<{
  sceneId?: string
  nodes: readonly SpatialNode[]
  objects: readonly SpatialObject[]
  sceneVersion: string
  time: number
  issues: readonly SpatialError[]
}>
export interface SpatialIndex extends SpatialSnapshot {
  get(id: string): SpatialObject
  search(box: Box3): SpatialObject[]
  visit(
    test: (box: Box3) => boolean,
    hit: (object: SpatialObject) => void,
    order?: (box: Box3) => number,
  ): void
  update(next: SpatialSnapshot): void
  dispose(): void
}
const context = Symbol('spatialBudget')
type Meter = {
  signal?: AbortSignal
  end: number
  triangles: number
  candidates: number
  bytes: number
  checks: number
}
export type Budget = {
  signal?: AbortSignal
  timeoutMs?: number
  maxTriangles?: number
  maxCandidates?: number
  maxBytes?: number
  [context]?: Meter
}
function meter(options: Budget) {
  if (options[context]) return options[context]
  const {
    signal,
    timeoutMs = 30000,
    maxTriangles = 5000000,
    maxBytes = 512 * 1024 * 1024,
    maxCandidates = 100000,
  } = options
  check(
    Number.isFinite(timeoutMs) &&
      timeoutMs >= 0 &&
      timeoutMs <= 2147483647 &&
      Number.isSafeInteger(maxTriangles) &&
      maxTriangles > 0 &&
      maxTriangles <= 50000000 &&
      Number.isSafeInteger(maxBytes) &&
      maxBytes > 0 &&
      maxBytes <= 4294967296 &&
      Number.isSafeInteger(maxCandidates) &&
      maxCandidates > 0 &&
      maxCandidates <= 1000000,
    'INVALID_INPUT',
    '计算预算无效',
  )
  return {
    signal,
    end: performance.now() + timeoutMs,
    triangles: maxTriangles,
    candidates: maxCandidates,
    bytes: maxBytes,
    checks: 0,
  }
}
function debit(
  m: Meter,
  key: 'triangles' | 'bytes' | 'candidates',
  cost: number,
) {
  check(!m.signal?.aborted, 'ABORTED', '计算已取消')
  check(
    Number.isSafeInteger(cost) && cost >= 0,
    'INVALID_INPUT',
    '计费数量无效',
  )
  m[key] -= cost
  check(
    m[key] >= 0 && m.bytes >= 0 && m.triangles >= 0 && m.candidates >= 0,
    'BUDGET_EXCEEDED',
    '计算量或内存超限',
  )
  if ((m.checks++ & 63) === 0 || cost === 0)
    check(performance.now() < m.end, 'BUDGET_EXCEEDED', '执行时间超限')
}
export function scopedBudget<T extends Budget>(options: T): T {
  const m = meter(options)
  debit(m, 'triangles', 0)
  return {...options, [context]: m}
}
export function budget(options: Budget) {
  const m = meter(options)
  return (cost: number, bytes = 0) => {
    if (bytes) debit(m, 'bytes', bytes)
    debit(m, 'triangles', cost)
  }
}
export function chargeBytes(options: Budget, bytes: number) {
  debit(meter(options), 'bytes', bytes)
}
export function chargeCandidates(options: Budget, count: number) {
  debit(meter(options), 'candidates', count)
}
export function remainingMs(options: Budget) {
  const m = meter(options)
  debit(m, 'triangles', 0)
  return Math.max(1, Math.ceil(m.end - performance.now()))
}
