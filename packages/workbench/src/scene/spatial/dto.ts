import {
  Box2,
  Box3,
  Color,
  Euler,
  Matrix3,
  Matrix4,
  OrthographicCamera,
  PerspectiveCamera,
  Quaternion,
  Ray,
  Sphere,
  Vector2,
  Vector3,
  Vector4,
} from 'three'
import {OBB} from 'three/examples/jsm/math/OBB.js'
import type {SpatialCamera} from './camera'
import type {SpatialDependencies} from './snapshot'
import type {Budget, SpatialSnapshot} from './types'
import {SpatialError, scopedBudget} from './types'

export const SPATIAL_API_VERSION = 1 as const
export const SPATIAL_SCHEMA_VERSION = 'db01.i4/1' as const
export const SPATIAL_COMMAND_NAMES = [
  'spatial.query',
  'spatial.solve',
  'spatial.apply',
  'spatial.commit',
  'spatial.cancel',
  'spatial.recover',
] as const
export const SPATIAL_MAX_TIMEOUT_MS = 2_147_483_647
export const SPATIAL_MAX_TRIANGLES = 50_000_000
export const SPATIAL_MAX_CANDIDATES = 1_000_000
export const SPATIAL_MAX_BYTES = 4_294_967_296
export const SPATIAL_MAX_PIXELS = 8_388_608

Object.freeze(SPATIAL_COMMAND_NAMES)

export type SpatialCommandName = (typeof SPATIAL_COMMAND_NAMES)[number]
export type SpatialJsonPrimitive = string | number | boolean | null
export type SpatialJsonValue =
  | SpatialJsonPrimitive
  | SpatialJsonValue[]
  | {[key: string]: SpatialJsonValue}
export type SpatialJsonObject = {[key: string]: SpatialJsonValue}
export type SpatialVec3Dto = {x: number; y: number; z: number}
export type SpatialVec2Dto = {x: number; y: number}
export type SpatialQuaternionDto = {
  x: number
  y: number
  z: number
  w: number
}
export type SpatialBox3Dto = {min: SpatialVec3Dto; max: SpatialVec3Dto}
export type SpatialSphereDto = {center: SpatialVec3Dto; radius: number}
export type SpatialRayDto = {
  origin: SpatialVec3Dto
  direction: SpatialVec3Dto
}
export type SpatialBudgetDto = {
  timeoutMs?: number
  maxTriangles?: number
  maxCandidates?: number
  maxBytes?: number
}
export type SpatialCursorDto = {
  scene: string
  incarnation: string
  revision: number
}

export type SpatialCaptureItem = Readonly<{
  uid: string
  parent?: string
  dynamic: boolean
  positive: boolean
  operations: readonly string[]
}>
export type SpatialCaptureEnvelope = Readonly<{
  snapshot: SpatialSnapshot
  cursor: SpatialCursorDto
  items: readonly SpatialCaptureItem[]
  spatialRevision?: string
}>

export type SpatialQueryOptions = {
  include?: readonly string[]
  exclude?: readonly string[]
  types?: readonly string[]
  ancestor?: string
  visibleOnly?: boolean
  maxDistance?: number
  limit?: number
  region?: Box3
}

export type SpatialCollisionOptions = {
  include?: readonly string[]
  exclude?: readonly string[]
  whitelist?: readonly (readonly [string, string])[]
  includeHidden?: boolean
  maxPairs?: number
}

export type SpatialProposalTransformDto = {
  uid: string
  props: Record<string, Record<string, number>>
}
export type SpatialProposalObjectDto = {
  objectId: string
  status: string
  world: number[]
  localTRS?: unknown
  supportId?: string
  supportIds?: string[]
  precision?: string
  collisions?: SpatialJsonValue
}
export type SpatialProposalDto = {
  schemaVersion: typeof SPATIAL_SCHEMA_VERSION
  apiVersion: typeof SPATIAL_API_VERSION
  kind: 'spatial-proposal'
  status: 'placed' | 'COMPLETE'
  changed: boolean
  operation: string
  cursor: SpatialCursorDto
  spatialRevision?: string
  dependencies: SpatialDependencies
  objects: SpatialProposalObjectDto[]
  transforms: SpatialProposalTransformDto[]
}

export type SpatialQueryRequest = {
  operation: string
  input?: Record<string, unknown>
  expectedRevision?: number
  time?: number
  budget?: SpatialBudgetDto
}
export type SpatialSolveRequest = SpatialQueryRequest
export type SpatialApplyRequest = {
  proposal: SpatialProposalDto
  expectedRevision: number
  mode?: 'preflight' | 'begin' | 'submit'
}

export type SpatialCommandResult = {
  schemaVersion: typeof SPATIAL_SCHEMA_VERSION
  apiVersion: typeof SPATIAL_API_VERSION
  command: SpatialCommandName
  operation: string
  status: string
  revision: number
  snapshot: {
    scene: string
    incarnation: string
    revision: number
    sceneVersion: string
    time: number
    objects: number
    spatialRevision?: string
    issues: {code: string; message: string; objectId?: string}[]
  }
  precision: string | null
  result: SpatialJsonValue
  proposal?: SpatialProposalDto
}

export function plainRecord(
  value: unknown,
  label: string,
): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new SpatialError('INVALID_INPUT', `${label} 必须是对象`)
  return value as Record<string, unknown>
}

export function knownFields(
  value: unknown,
  allowed: readonly string[],
  label: string,
): Record<string, unknown> {
  const object = plainRecord(value, label)
  const set = new Set(allowed)
  for (const key of Object.keys(object))
    if (!set.has(key))
      throw new SpatialError('INVALID_INPUT', `${label} 包含未知字段 ${key}`)
  return object
}

export function finiteNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value))
    throw new SpatialError('INVALID_INPUT', `${label} 必须是有限数字`)
  return value
}

export function integerNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value))
    throw new SpatialError('INVALID_INPUT', `${label} 必须是安全整数`)
  return value
}

export function nonemptyString(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 1024)
    throw new SpatialError('INVALID_INPUT', `${label} 必须是非空短字符串`)
  return value
}

export function objectId(value: unknown, label = 'objectId'): string {
  return nonemptyString(value, label)
}

export function vec3(value: unknown, label = 'vector'): Vector3 {
  const object = knownFields(value, ['x', 'y', 'z'], label)
  return new Vector3(
    finiteNumber(object.x, `${label}.x`),
    finiteNumber(object.y, `${label}.y`),
    finiteNumber(object.z, `${label}.z`),
  )
}

export function vec2(value: unknown, label = 'vector'): Vector2 {
  const object = knownFields(value, ['x', 'y'], label)
  return new Vector2(
    finiteNumber(object.x, `${label}.x`),
    finiteNumber(object.y, `${label}.y`),
  )
}

export function quaternion(value: unknown, label = 'quaternion'): Quaternion {
  const object = knownFields(value, ['x', 'y', 'z', 'w'], label)
  const result = new Quaternion(
    finiteNumber(object.x, `${label}.x`),
    finiteNumber(object.y, `${label}.y`),
    finiteNumber(object.z, `${label}.z`),
    finiteNumber(object.w, `${label}.w`),
  )
  const scale = Math.max(
    Math.abs(result.x),
    Math.abs(result.y),
    Math.abs(result.z),
    Math.abs(result.w),
  )
  if (!(scale > 0) || !Number.isFinite(result.lengthSq()))
    throw new SpatialError('INVALID_INPUT', `${label} 长度为零`)
  result.set(
    result.x / scale,
    result.y / scale,
    result.z / scale,
    result.w / scale,
  )
  return result.normalize()
}

export function matrix4(value: unknown, label = 'matrix'): Matrix4 {
  if (
    !Array.isArray(value) ||
    value.length !== 16 ||
    value.some((item) => typeof item !== 'number' || !Number.isFinite(item))
  )
    throw new SpatialError('INVALID_INPUT', `${label} 必须是 16 个有限数字`)
  const result = new Matrix4().fromArray(value as number[])
  const elements = result.elements
  if (
    elements[3] !== 0 ||
    elements[7] !== 0 ||
    elements[11] !== 0 ||
    elements[15] !== 1 ||
    !Number.isFinite(result.determinant()) ||
    result.determinant() === 0
  )
    throw new SpatialError(
      'INVALID_TRANSFORM',
      `${label} 必须是有限可逆仿射矩阵`,
    )
  return result
}

export function box3(value: unknown, label = 'box'): Box3 {
  const object = knownFields(value, ['min', 'max'], label)
  const result = new Box3(
    vec3(object.min, `${label}.min`),
    vec3(object.max, `${label}.max`),
  )
  if (result.isEmpty())
    throw new SpatialError('INVALID_INPUT', `${label} 区域为空`)
  return result
}

export function box2(value: unknown, label = 'box'): Box2 {
  const object = knownFields(value, ['min', 'max'], label)
  const min = vec2(object.min, `${label}.min`)
  const max = vec2(object.max, `${label}.max`)
  if (min.x > max.x || min.y > max.y)
    throw new SpatialError('INVALID_INPUT', `${label} 区域为空`)
  return new Box2(min, max)
}

export function sphere(value: unknown, label = 'sphere'): Sphere {
  const object = knownFields(value, ['center', 'radius'], label)
  const radius = finiteNumber(object.radius, `${label}.radius`)
  if (radius < 0)
    throw new SpatialError('INVALID_INPUT', `${label}.radius 不得为负`)
  return new Sphere(vec3(object.center, `${label}.center`), radius)
}

export function ray(value: unknown, label = 'ray'): Ray {
  const object = knownFields(value, ['origin', 'direction'], label)
  const direction = vec3(object.direction, `${label}.direction`)
  if (direction.lengthSq() === 0)
    throw new SpatialError('INVALID_INPUT', `${label}.direction 长度为零`)
  return new Ray(vec3(object.origin, `${label}.origin`), direction.normalize())
}

export function stringList(
  value: unknown,
  label: string,
  max = 100000,
): string[] {
  if (!Array.isArray(value) || value.length > max)
    throw new SpatialError('INVALID_INPUT', `${label} 数量超限或类型无效`)
  const result = value.map((item, index) =>
    objectId(item, `${label}[${index}]`),
  )
  if (new Set(result).size !== result.length)
    throw new SpatialError('INVALID_INPUT', `${label} 包含重复标识`)
  return result
}

export function optionalStringList(
  object: Record<string, unknown>,
  key: string,
  max = 100000,
): string[] | undefined {
  return object[key] === undefined
    ? undefined
    : stringList(object[key], key, max)
}

export function parseBudget(value: unknown, signal?: AbortSignal): Budget {
  if (value === undefined)
    return scopedBudget(signal === undefined ? {} : {signal})
  const object = knownFields(
    value,
    ['timeoutMs', 'maxTriangles', 'maxCandidates', 'maxBytes'],
    'budget',
  )
  const budget: Budget = signal === undefined ? {} : {signal}
  if (object.timeoutMs !== undefined) {
    const timeoutMs = finiteNumber(object.timeoutMs, 'budget.timeoutMs')
    if (timeoutMs <= 0 || timeoutMs > SPATIAL_MAX_TIMEOUT_MS)
      throw new SpatialError('INVALID_INPUT', 'budget.timeoutMs 超出允许范围')
    budget.timeoutMs = timeoutMs
  }
  if (object.maxTriangles !== undefined) {
    const maxTriangles = integerNumber(
      object.maxTriangles,
      'budget.maxTriangles',
    )
    if (maxTriangles < 1 || maxTriangles > SPATIAL_MAX_TRIANGLES)
      throw new SpatialError(
        'INVALID_INPUT',
        'budget.maxTriangles 超出允许范围',
      )
    budget.maxTriangles = maxTriangles
  }
  if (object.maxCandidates !== undefined) {
    const maxCandidates = integerNumber(
      object.maxCandidates,
      'budget.maxCandidates',
    )
    if (maxCandidates < 1 || maxCandidates > SPATIAL_MAX_CANDIDATES)
      throw new SpatialError(
        'INVALID_INPUT',
        'budget.maxCandidates 超出允许范围',
      )
    budget.maxCandidates = maxCandidates
  }
  if (object.maxBytes !== undefined) {
    const maxBytes = integerNumber(object.maxBytes, 'budget.maxBytes')
    if (maxBytes < 1 || maxBytes > SPATIAL_MAX_BYTES)
      throw new SpatialError('INVALID_INPUT', 'budget.maxBytes 超出允许范围')
    budget.maxBytes = maxBytes
  }
  return scopedBudget(budget)
}

export function parseRequestEnvelope(
  value: unknown,
  label: string,
  signal?: AbortSignal,
) {
  const object = knownFields(
    value,
    ['operation', 'input', 'expectedRevision', 'time', 'budget'],
    label,
  )
  const operation = nonemptyString(object.operation, `${label}.operation`)
  const expectedRevision =
    object.expectedRevision === undefined
      ? undefined
      : integerNumber(object.expectedRevision, `${label}.expectedRevision`)
  if (expectedRevision !== undefined && expectedRevision < 0)
    throw new SpatialError('INVALID_INPUT', 'expectedRevision 不得为负')
  const time =
    object.time === undefined
      ? undefined
      : finiteNumber(object.time, `${label}.time`)
  const input =
    object.input === undefined
      ? {}
      : plainRecord(object.input, `${label}.input`)
  return {
    operation,
    input,
    expectedRevision,
    time,
    budget: parseBudget(object.budget, signal),
  }
}

export function parseQueryOptions(
  value: unknown,
  label = 'options',
): SpatialQueryOptions {
  if (value === undefined) return {}
  const object = knownFields(
    value,
    [
      'include',
      'exclude',
      'types',
      'ancestor',
      'visibleOnly',
      'maxDistance',
      'limit',
      'region',
    ],
    label,
  )
  const result: SpatialQueryOptions = {
    include: optionalStringList(object, 'include', 100000),
    exclude: optionalStringList(object, 'exclude', 100000),
    types: optionalStringList(object, 'types', 128),
  }
  if (object.ancestor !== undefined)
    result.ancestor = objectId(object.ancestor, `${label}.ancestor`)
  if (object.visibleOnly !== undefined) {
    if (typeof object.visibleOnly !== 'boolean')
      throw new SpatialError('INVALID_INPUT', 'visibleOnly 必须是布尔值')
    result.visibleOnly = object.visibleOnly
  }
  if (object.maxDistance !== undefined) {
    result.maxDistance = finiteNumber(
      object.maxDistance,
      `${label}.maxDistance`,
    )
    if (result.maxDistance < 0)
      throw new SpatialError('INVALID_INPUT', 'maxDistance 不得为负')
  }
  if (object.limit !== undefined) {
    result.limit = integerNumber(object.limit, `${label}.limit`)
    if (result.limit < 1 || result.limit > 100000)
      throw new SpatialError('INVALID_INPUT', 'limit 超出范围')
  }
  if (object.region !== undefined)
    result.region = box3(object.region, `${label}.region`)
  return result
}

export function parseCollisionOptions(
  value: unknown,
  label = 'options',
): SpatialCollisionOptions {
  if (value === undefined) return {}
  const object = knownFields(
    value,
    ['include', 'exclude', 'whitelist', 'includeHidden', 'maxPairs'],
    label,
  )
  const result: SpatialCollisionOptions = {
    include: optionalStringList(object, 'include', 100000),
    exclude: optionalStringList(object, 'exclude', 100000),
  }
  if (object.whitelist !== undefined) {
    if (!Array.isArray(object.whitelist) || object.whitelist.length > 100000)
      throw new SpatialError('INVALID_INPUT', 'whitelist 数量无效')
    result.whitelist = object.whitelist.map((pair, index) => {
      if (!Array.isArray(pair) || pair.length !== 2)
        throw new SpatialError(
          'INVALID_INPUT',
          `whitelist[${index}] 必须是对象对`,
        )
      return [
        objectId(pair[0], `whitelist[${index}][0]`),
        objectId(pair[1], `whitelist[${index}][1]`),
      ] as const
    })
  }
  if (object.includeHidden !== undefined) {
    if (typeof object.includeHidden !== 'boolean')
      throw new SpatialError('INVALID_INPUT', 'includeHidden 必须是布尔值')
    result.includeHidden = object.includeHidden
  }
  if (object.maxPairs !== undefined) {
    result.maxPairs = integerNumber(object.maxPairs, `${label}.maxPairs`)
    if (result.maxPairs < 0 || result.maxPairs > 100000)
      throw new SpatialError('INVALID_INPUT', 'maxPairs 超出范围')
  }
  return result
}

type CameraFields = {
  cameraId: string
}
function cameraReference(value: unknown): CameraFields | null {
  const object = plainRecord(value, 'camera')
  if (Object.keys(object).length === 1 && object.cameraId !== undefined)
    return {cameraId: nonemptyString(object.cameraId, 'camera.cameraId')}
  return null
}

export function resolveCamera(
  value: unknown,
  lookup?: (id: string, time?: number) => SpatialCamera | undefined,
  time?: number,
): SpatialCamera {
  const reference = cameraReference(value)
  if (reference) {
    const camera = lookup?.(reference.cameraId, time)
    if (!camera)
      throw new SpatialError(
        'CAPABILITY_UNAVAILABLE',
        `无法解析摄影机 ${reference.cameraId} 与采样时间 ${time ?? 'current'}`,
      )
    return camera
  }
  const object = plainRecord(value, 'camera')
  const kind = object.kind
  if (kind !== 'perspective' && kind !== 'orthographic')
    throw new SpatialError(
      'INVALID_INPUT',
      'camera.kind 必须是 perspective 或 orthographic',
    )
  const position = vec3(object.position, 'camera.position')
  const orientation =
    object.quaternion !== undefined
      ? quaternion(object.quaternion, 'camera.quaternion')
      : new Quaternion()
  const lookAt =
    object.lookAt !== undefined
      ? vec3(object.lookAt, 'camera.lookAt')
      : undefined
  if (object.quaternion !== undefined && lookAt)
    throw new SpatialError(
      'INVALID_INPUT',
      'camera.quaternion 与 camera.lookAt 只能提供一个',
    )
  const up =
    object.up !== undefined
      ? vec3(object.up, 'camera.up')
      : new Vector3(0, 1, 0)
  if (up.lengthSq() === 0)
    throw new SpatialError('INVALID_INPUT', 'camera.up 长度为零')
  const near = finiteNumber(object.near, 'camera.near')
  const far = finiteNumber(object.far, 'camera.far')
  if (near < 0 || far <= near || far <= 0)
    throw new SpatialError('INVALID_INPUT', '摄影机裁剪范围无效')
  const common = [
    'kind',
    'position',
    'quaternion',
    'lookAt',
    'up',
    'near',
    'far',
    'zoom',
    'reversedDepth',
  ]
  const camera: SpatialCamera =
    kind === 'perspective'
      ? new PerspectiveCamera(
          finiteNumber(object.fov, 'camera.fov'),
          finiteNumber(object.aspect, 'camera.aspect'),
          near,
          far,
        )
      : new OrthographicCamera(
          finiteNumber(object.left, 'camera.left'),
          finiteNumber(object.right, 'camera.right'),
          finiteNumber(object.top, 'camera.top'),
          finiteNumber(object.bottom, 'camera.bottom'),
          near,
          far,
        )
  knownFields(
    object,
    kind === 'perspective'
      ? [...common, 'fov', 'aspect']
      : [...common, 'left', 'right', 'top', 'bottom'],
    'camera',
  )
  if (camera instanceof OrthographicCamera && camera.left >= camera.right)
    throw new SpatialError('INVALID_INPUT', '正交摄影机左右边界无效')
  if (camera instanceof OrthographicCamera && camera.bottom >= camera.top)
    throw new SpatialError('INVALID_INPUT', '正交摄影机上下边界无效')
  if (
    'isPerspectiveCamera' in camera &&
    (!(camera.fov > 0 && camera.fov < 180) || !(camera.aspect > 0))
  )
    throw new SpatialError('INVALID_INPUT', '透视摄影机参数无效')
  camera.position.copy(position)
  camera.up.copy(up)
  if (object.zoom !== undefined)
    camera.zoom = finiteNumber(object.zoom, 'camera.zoom')
  if (camera.zoom <= 0)
    throw new SpatialError('INVALID_INPUT', 'camera.zoom 必须为正数')
  if (object.reversedDepth !== undefined) {
    if (typeof object.reversedDepth !== 'boolean')
      throw new SpatialError('INVALID_INPUT', 'reversedDepth 必须是布尔值')
    if (object.reversedDepth)
      throw new SpatialError(
        'CAPABILITY_UNAVAILABLE',
        '当前 Three.js 版本不支持写入 reversedDepth',
      )
  }
  camera.updateProjectionMatrix()
  if (lookAt) {
    if (lookAt.distanceToSquared(position) === 0)
      throw new SpatialError('INVALID_INPUT', 'lookAt 与 position 重合')
    camera.lookAt(lookAt)
  } else camera.quaternion.copy(orientation)
  camera.updateMatrixWorld(true)
  return camera
}

export function serializeCamera(camera: SpatialCamera): SpatialJsonObject {
  const common: SpatialJsonObject = {
    kind: 'isPerspectiveCamera' in camera ? 'perspective' : 'orthographic',
    position: vectorDto(camera.position),
    quaternion: {
      x: camera.quaternion.x,
      y: camera.quaternion.y,
      z: camera.quaternion.z,
      w: camera.quaternion.w,
    },
    up: vectorDto(camera.up),
    near: camera.near,
    far: camera.far,
    zoom: camera.zoom,
    reversedDepth: camera.reversedDepth,
  }
  return 'isPerspectiveCamera' in camera
    ? {...common, fov: camera.fov, aspect: camera.aspect}
    : {
        ...common,
        left: camera.left,
        right: camera.right,
        top: camera.top,
        bottom: camera.bottom,
      }
}

export function vectorDto(value: Vector3): SpatialVec3Dto {
  return {x: value.x, y: value.y, z: value.z}
}

function stableJsonOrder(value: SpatialJsonValue) {
  return JSON.stringify(value)
}

const jsonConstructors = new WeakSet<object>()

export function jsonValue(
  value: unknown,
  depth = 0,
  ancestors: WeakSet<object> = jsonConstructors,
): SpatialJsonValue {
  if (depth > 24) throw new SpatialError('INVALID_INPUT', '空间结果嵌套过深')
  if (value === null || typeof value === 'string' || typeof value === 'boolean')
    return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value))
      throw new SpatialError('INVALID_INPUT', '空间结果包含非有限数字')
    return value
  }
  if (typeof value === 'undefined') return null
  if (typeof value === 'function' || typeof value === 'symbol')
    throw new SpatialError('INVALID_INPUT', '空间结果包含不可序列化字段')
  if (typeof value !== 'object')
    throw new SpatialError('INVALID_INPUT', '空间结果无法序列化')
  if (ancestors.has(value))
    throw new SpatialError('INVALID_INPUT', '空间结果包含循环引用')
  if (ArrayBuffer.isView(value)) {
    if (value instanceof DataView)
      throw new SpatialError('INVALID_INPUT', '空间结果包含不支持的二进制视图')
    return Array.from(value as unknown as ArrayLike<number>, (item) =>
      jsonValue(item, depth + 1, ancestors),
    )
  }
  const known =
    value instanceof PerspectiveCamera ||
    value instanceof OrthographicCamera ||
    value instanceof Vector2 ||
    value instanceof Vector3 ||
    value instanceof Vector4 ||
    value instanceof Quaternion ||
    value instanceof Euler ||
    value instanceof Matrix3 ||
    value instanceof Matrix4 ||
    value instanceof Box2 ||
    value instanceof Box3 ||
    value instanceof Sphere ||
    value instanceof OBB ||
    value instanceof Ray ||
    value instanceof Color
  if (!known && !Array.isArray(value)) {
    if (value instanceof Set || value instanceof Map) {
      ancestors.add(value)
      try {
        if (value instanceof Set)
          return [...value]
            .map((item) => jsonValue(item, depth + 1, ancestors))
            .sort((a, b) =>
              stableJsonOrder(a).localeCompare(stableJsonOrder(b)),
            )
        return [...value.entries()]
          .map(
            ([key, item]) =>
              [
                jsonValue(key, depth + 1, ancestors),
                jsonValue(item, depth + 1, ancestors),
              ] as [SpatialJsonValue, SpatialJsonValue],
          )
          .sort((a, b) =>
            stableJsonOrder(a[0]).localeCompare(stableJsonOrder(b[0])),
          )
      } finally {
        ancestors.delete(value)
      }
    }
    const prototype = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null)
      throw new SpatialError('INVALID_INPUT', '空间结果包含未支持的对象类型')
  }
  ancestors.add(value)
  try {
    if (Array.isArray(value))
      return value.map((item) => jsonValue(item, depth + 1, ancestors))
    if (
      value instanceof PerspectiveCamera ||
      value instanceof OrthographicCamera
    )
      return serializeCamera(value)
    if (value instanceof Vector2) return {x: value.x, y: value.y}
    if (value instanceof Vector3) return vectorDto(value)
    if (value instanceof Vector4)
      return {x: value.x, y: value.y, z: value.z, w: value.w}
    if (value instanceof Quaternion)
      return {x: value.x, y: value.y, z: value.z, w: value.w}
    if (value instanceof Euler)
      return {x: value.x, y: value.y, z: value.z, order: value.order}
    if (value instanceof Matrix3) return Array.from(value.toArray())
    if (value instanceof Matrix4) return Array.from(value.toArray())
    if (value instanceof Box2)
      return {
        min: {x: value.min.x, y: value.min.y},
        max: {x: value.max.x, y: value.max.y},
      }
    if (value instanceof Box3)
      return {min: vectorDto(value.min), max: vectorDto(value.max)}
    if (value instanceof Sphere)
      return {center: vectorDto(value.center), radius: value.radius}
    if (value instanceof OBB)
      return {
        center: vectorDto(value.center),
        halfSize: vectorDto(value.halfSize),
        rotation: Array.from(value.rotation.elements),
      }
    if (value instanceof Ray)
      return {
        origin: vectorDto(value.origin),
        direction: vectorDto(value.direction),
      }
    if (value instanceof Color) return {hex: '#' + value.getHexString()}
    const result: SpatialJsonObject = {}
    for (const key of Object.keys(value as object).sort()) {
      const item = (value as Record<string, unknown>)[key]
      if (typeof item === 'function' || typeof item === 'symbol')
        throw new SpatialError(
          'INVALID_INPUT',
          `空间结果字段 ${key} 包含不可序列化值`,
        )
      result[key] = jsonValue(item, depth + 1, ancestors)
    }
    return result
  } finally {
    ancestors.delete(value)
  }
}

export function collectPrecision(value: unknown): string | null {
  const values = new Set<string>()
  const seen = new Set<object>()
  function visit(input: unknown, depth: number) {
    if (depth > 16 || !input || typeof input !== 'object') return
    if (seen.has(input)) return
    seen.add(input)
    const record = input as Record<string, unknown>
    if (typeof record.precision === 'string') values.add(record.precision)
    for (const key of ['subjects', 'results', 'plans', 'candidates']) {
      const list = record[key]
      if (Array.isArray(list)) list.forEach((item) => visit(item, depth + 1))
    }
    if (
      record.result &&
      typeof record.result === 'object' &&
      !Array.isArray(record.result)
    )
      visit(record.result, depth + 1)
  }
  visit(value, 0)
  if (!values.size) return null
  return [...values].sort().join(',')
}

export function snapshotSummary(capture: SpatialCaptureEnvelope) {
  return {
    scene: capture.cursor.scene,
    incarnation: capture.cursor.incarnation,
    revision: capture.cursor.revision,
    sceneVersion: capture.snapshot.sceneVersion,
    time: capture.snapshot.time,
    objects: capture.snapshot.objects.length,
    ...(capture.spatialRevision === undefined
      ? {}
      : {spatialRevision: capture.spatialRevision}),
    issues: capture.snapshot.issues.map((issue) => ({
      code: issue.code,
      message: issue.message,
      ...(issue.objectId === undefined ? {} : {objectId: issue.objectId}),
    })),
  }
}

export function assertCaptureRevision(
  capture: SpatialCaptureEnvelope,
  expectedRevision?: number,
) {
  if (
    expectedRevision !== undefined &&
    capture.cursor.revision !== expectedRevision
  )
    throw new SpatialError(
      'STALE_SNAPSHOT',
      `场景版本已变化: expected ${expectedRevision}, actual ${capture.cursor.revision}`,
    )
}
