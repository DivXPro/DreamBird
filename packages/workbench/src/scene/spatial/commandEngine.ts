import {Euler, Matrix4, Quaternion, Vector3} from 'three'
import type {WebGLRenderer} from 'three'
import type {CameraCandidateOptions, VisibilityOptions} from './camera'
import {createCameraAnalyzer} from './camera'
import {analyzeCameraTimeline} from './camera/timeline'
import {createCollisionDetector} from './collision'
import type {PairOptions} from './collision'
import {createSpatialDiagnostics} from './diagnostics'
import type {DiagnosticOptions} from './diagnostics'
import {
  SPATIAL_API_VERSION,
  SPATIAL_MAX_PIXELS,
  SPATIAL_SCHEMA_VERSION,
  assertCaptureRevision,
  box3,
  collectPrecision,
  finiteNumber,
  integerNumber,
  jsonValue,
  knownFields,
  matrix4,
  nonemptyString,
  objectId,
  optionalStringList,
  parseCollisionOptions,
  parseQueryOptions,
  parseRequestEnvelope,
  plainRecord,
  ray,
  resolveCamera,
  snapshotSummary,
  sphere,
  stringList,
  vec2,
  vec3,
} from './dto'
import type {
  SpatialCaptureEnvelope,
  SpatialCommandName,
  SpatialCommandResult,
  SpatialCursorDto,
  SpatialJsonValue,
  SpatialProposalDto,
  SpatialProposalObjectDto,
  SpatialProposalTransformDto,
} from './dto'
import {validMatrix} from './geometry'
import {createLayoutSolver} from './layout'
import type {SearchOptions} from './layout'
import {createSpatialIndex} from './spatialIndex'
import {createPlacementSolver} from './placement'
import type {
  AlignmentOptions,
  ArrangementOptions,
  DistributionOptions,
  GridOptions,
  PlacementOptions,
  SnapOptions,
  SpacingOptions,
  WallPlacementOptions,
} from './placement'
import {createSpatialQuery} from './query'
import {assertFresh, dependencies} from './snapshot'
import type {SpatialCamera} from './camera'
import type {Budget, SpatialIndex, SpatialObject} from './types'
import {SpatialError, check} from './types'

export const SPATIAL_QUERY_OPERATIONS = [
  'getBounds',
  'getWorldBounds',
  'getCombinedBounds',
  'bounds',
  'raycast',
  'raycastAll',
  'raycastBatch',
  'closestPoint',
  'nearestObject',
  'nearestObjects',
  'distanceBetween',
  'distanceToSurface',
  'queryBox',
  'querySphere',
  'queryRadius',
  'findObjectsInRegion',
  'findObjectsInDirection',
  'intersects',
  'containsPoint',
  'containsObject',
  'checkCollision',
  'collision',
  'checkCollisions',
  'collisions',
  'findOverlaps',
  'overlaps',
  'findIntersections',
  'intersections',
  'checkClearance',
  'clearance',
  'validateTransform',
  'projectPoint',
  'unprojectPoint',
  'screenRay',
  'getScreenBounds',
  'screenBounds',
  'isInFrustum',
  'analyzeVisibility',
  'visibility',
  'analyzeOcclusion',
  'occlusion',
  'findOccluders',
  'occluders',
  'measureScreenCoverage',
  'screenCoverage',
  'composition',
  'diagnostics',
  'findFreeSpace',
  'findPlacementCandidates',
  'findAvailableSurface',
  'cameraTimeline',
] as const
Object.freeze(SPATIAL_QUERY_OPERATIONS)
export type SpatialQueryOperation = (typeof SPATIAL_QUERY_OPERATIONS)[number]

export const SPATIAL_SOLVE_OPERATIONS = [
  'findGround',
  'dropToGround',
  'placeOnSurface',
  'snapToSurface',
  'snapToVertex',
  'snapToEdge',
  'snapToFace',
  'alignToNormal',
  'placeAgainstWall',
  'alignObjects',
  'distributeObjects',
  'spaceObjects',
  'arrangeGrid',
  'solveLayout',
  'fitCameraToObjects',
  'suggestCameraDistance',
  'suggestCameraTransform',
  'evaluateCameraCandidates',
] as const
Object.freeze(SPATIAL_SOLVE_OPERATIONS)
export type SpatialSolveOperation = (typeof SPATIAL_SOLVE_OPERATIONS)[number]

export type SpatialCommandHost = {
  capture(request: {
    expectedRevision?: number
    time?: number
    budget: Budget
  }): SpatialCaptureEnvelope | Promise<SpatialCaptureEnvelope>
  createIndex?(
    snapshot: SpatialCaptureEnvelope['snapshot'],
    budget: Budget,
  ): SpatialIndex | Promise<SpatialIndex>
  camera?(id: string, time?: number): SpatialCamera | undefined
  renderer?(): WebGLRenderer | undefined
  apply?(
    proposal: SpatialProposalDto,
    options: {
      expectedRevision: number
      mode: 'preflight' | 'begin' | 'submit'
    },
    context: SpatialCommandContext,
  ): Promise<SpatialApplyHostResult>
}

export type SpatialCommandContext = {
  signal?: AbortSignal
}

export type SpatialApplyHostResult = {
  status: string
  revision?: number
  result: unknown
  capture: SpatialCaptureEnvelope
}

const queryOperations = new Set<string>(SPATIAL_QUERY_OPERATIONS)
const solveOperations = new Set<string>(SPATIAL_SOLVE_OPERATIONS)
const axisValues = ['x', 'y', 'z'] as const
type Axis = (typeof axisValues)[number]

function assertOperation(
  operation: string,
  kind: 'query' | 'solve',
): asserts operation is SpatialQueryOperation | SpatialSolveOperation {
  const operations = kind === 'query' ? queryOperations : solveOperations
  if (!operations.has(operation))
    throw new SpatialError(
      'INVALID_INPUT',
      `不支持的空间${kind === 'query' ? '查询' : '求解'}操作 ${operation}`,
    )
}

function nonnegative(value: unknown, label: string): number {
  const result = finiteNumber(value, label)
  if (result < 0) throw new SpatialError('INVALID_INPUT', `${label} 不得为负`)
  return result
}

function positiveInteger(value: unknown, label: string, max: number): number {
  const result = integerNumber(value, label)
  if (result < 1 || result > max)
    throw new SpatialError('INVALID_INPUT', `${label} 超出允许范围`)
  return result
}

function booleanValue(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean')
    throw new SpatialError('INVALID_INPUT', `${label} 必须是布尔值`)
  return value
}

function axis(value: unknown, label = 'axis'): Axis {
  if (!axisValues.includes(value as Axis))
    throw new SpatialError('INVALID_INPUT', `${label} 必须是 x、y 或 z`)
  return value as Axis
}

function surfaceOptions(
  object: Record<string, unknown>,
  kind: 'placement' | 'snap' | 'wall',
): PlacementOptions | SnapOptions | WallPlacementOptions {
  const result: PlacementOptions & SnapOptions & WallPlacementOptions = {}
  if (object.supportId !== undefined)
    result.supportId = objectId(object.supportId, 'supportId')
  result.include = optionalStringList(object, 'include', 100000)
  result.exclude = optionalStringList(object, 'exclude', 100000)
  if (object.maxDistance !== undefined)
    result.maxDistance = nonnegative(object.maxDistance, 'maxDistance')
  if (object.visibleOnly !== undefined)
    result.visibleOnly = booleanValue(object.visibleOnly, 'visibleOnly')
  if (object.minUp !== undefined) {
    result.minUp = finiteNumber(object.minUp, 'minUp')
    if (result.minUp < 0 || result.minUp > 1)
      throw new SpatialError('INVALID_INPUT', 'minUp 必须在零到一之间')
  }
  if (object.world !== undefined) result.world = matrix4(object.world, 'world')
  if (object.offset !== undefined)
    result.offset = nonnegative(object.offset, 'offset')
  if (object.clearance !== undefined)
    result.clearance = nonnegative(object.clearance, 'clearance')
  if (object.allowLift !== undefined)
    result.allowLift = booleanValue(object.allowLift, 'allowLift')
  if (object.requireStable !== undefined)
    result.requireStable = booleanValue(object.requireStable, 'requireStable')
  if (object.centerOfMass !== undefined)
    result.centerOfMass = vec3(object.centerOfMass, 'centerOfMass')
  if (kind !== 'placement') {
    if (object.direction !== undefined)
      result.direction = vec3(object.direction, 'direction')
    if (object.from !== undefined) result.from = vec3(object.from, 'from')
  }
  if (kind === 'snap' || kind === 'wall') {
    if (object.contactPoint !== undefined)
      result.contactPoint = vec3(object.contactPoint, 'contactPoint')
    if (object.localAxis !== undefined)
      result.localAxis = vec3(object.localAxis, 'localAxis')
    if (object.keepAxis !== undefined)
      result.keepAxis = vec3(object.keepAxis, 'keepAxis')
  }
  return result
}

const groundFields = [
  'supportId',
  'include',
  'exclude',
  'maxDistance',
  'visibleOnly',
  'minUp',
  'world',
  'offset',
  'clearance',
  'allowLift',
  'requireStable',
  'centerOfMass',
] as const
const placementFields = [
  'objectId',
  'supportId',
  'include',
  'exclude',
  'maxDistance',
  'visibleOnly',
  'minUp',
  'world',
  'offset',
  'clearance',
  'allowLift',
  'requireStable',
  'centerOfMass',
] as const
const snapFields = [
  'objectId',
  'supportId',
  'include',
  'exclude',
  'maxDistance',
  'visibleOnly',
  'direction',
  'world',
  'from',
  'contactPoint',
  'localAxis',
  'keepAxis',
  'offset',
  'clearance',
] as const
const wallFields = [
  'objectId',
  'supportId',
  'include',
  'exclude',
  'maxDistance',
  'visibleOnly',
  'direction',
  'world',
  'from',
  'offset',
  'clearance',
  'maxUp',
  'localForward',
  'facing',
  'autoRotate',
] as const

function arrangementOptions(
  object: Record<string, unknown>,
): ArrangementOptions {
  const result: ArrangementOptions = {}
  if (object.fixedIds !== undefined)
    result.fixedIds = stringList(object.fixedIds, 'fixedIds', 512)
  if (object.space !== undefined) {
    if (object.space !== 'world' && object.space !== 'local')
      throw new SpatialError('INVALID_INPUT', 'space 必须是 world 或 local')
    result.space = object.space
  }
  if (object.referenceId !== undefined)
    result.referenceId = objectId(object.referenceId, 'referenceId')
  result.exclude = optionalStringList(object, 'exclude', 100000)
  if (object.clearance !== undefined)
    result.clearance = nonnegative(object.clearance, 'clearance')
  if (object.includeHidden !== undefined)
    result.includeHidden = booleanValue(object.includeHidden, 'includeHidden')
  return result
}

function parseSearchOptions(
  object: Record<string, unknown>,
  budget: Budget,
  kind: 'free' | 'candidates' | 'surface' | 'layout',
) {
  const result: SearchOptions = {
    ...budget,
    region: box3(object.region, 'region'),
  }
  if (object.supportId !== undefined)
    result.supportId = objectId(object.supportId, 'supportId')
  result.exclude = optionalStringList(object, 'exclude', 100000)
  if (object.clearance !== undefined)
    result.clearance = nonnegative(object.clearance, 'clearance')
  if (object.rotations !== undefined) {
    if (
      !Array.isArray(object.rotations) ||
      !object.rotations.length ||
      object.rotations.length > 360
    )
      throw new SpatialError('INVALID_INPUT', 'rotations 数量无效')
    result.rotations = object.rotations.map((value, index) =>
      finiteNumber(value, `rotations[${index}]`),
    )
  }
  if (object.step !== undefined) result.step = finiteNumber(object.step, 'step')
  if (result.step !== undefined && result.step <= 0)
    throw new SpatialError('INVALID_INPUT', 'step 必须为正数')
  if (object.maxCandidates !== undefined)
    result.maxCandidates = positiveInteger(
      object.maxCandidates,
      'maxCandidates',
      100000,
    )
  if (object.limit !== undefined)
    result.limit = positiveInteger(object.limit, 'limit', 10000)
  else if (kind === 'free' || kind === 'surface') result.limit = 1
  if (object.reserved !== undefined) {
    if (!Array.isArray(object.reserved) || object.reserved.length > 10000)
      throw new SpatialError('INVALID_INPUT', 'reserved 数量无效')
    result.reserved = object.reserved.map((value, index) =>
      box3(value, `reserved[${index}]`),
    )
  }
  if (object.mode !== undefined) {
    if (
      object.mode !== 'grid' &&
      object.mode !== 'wall' &&
      object.mode !== 'circle'
    )
      throw new SpatialError('INVALID_INPUT', 'mode 无效')
    result.mode = object.mode
  }
  if (object.center !== undefined) result.center = vec3(object.center, 'center')
  if (object.radius !== undefined)
    result.radius = nonnegative(object.radius, 'radius')
  if (object.fixed !== undefined && kind === 'layout')
    (result as SearchOptions & {fixed?: readonly string[]}).fixed = stringList(
      object.fixed,
      'fixed',
      512,
    )
  if (kind === 'surface' && result.supportId === undefined)
    throw new SpatialError(
      'INVALID_INPUT',
      'findAvailableSurface 需要 supportId',
    )
  return result
}

function parseCameraFitOptions(object: Record<string, unknown>): {
  options: CameraCandidateOptions
  rendererRequested: boolean
} {
  const result: CameraCandidateOptions = {}
  if (object.direction !== undefined)
    result.direction = vec3(object.direction, 'direction')
  if (object.up !== undefined) result.up = vec3(object.up, 'up')
  if (object.directions !== undefined) {
    if (!Array.isArray(object.directions) || object.directions.length > 128)
      throw new SpatialError('INVALID_INPUT', 'directions 数量无效')
    result.directions = object.directions.map((value, index) =>
      vec3(value, `directions[${index}]`),
    )
  }
  if (object.safeMargin !== undefined)
    result.safeMargin = finiteNumber(object.safeMargin, 'safeMargin')
  if (object.frameFill !== undefined)
    result.frameFill = finiteNumber(object.frameFill, 'frameFill')
  if (object.focalLength !== undefined)
    result.focalLength = finiteNumber(object.focalLength, 'focalLength')
  if (object.focalLengthRange !== undefined) {
    if (
      !Array.isArray(object.focalLengthRange) ||
      object.focalLengthRange.length !== 2
    )
      throw new SpatialError('INVALID_INPUT', 'focalLengthRange 需要两个数字')
    result.focalLengthRange = [
      finiteNumber(object.focalLengthRange[0], 'focalLengthRange[0]'),
      finiteNumber(object.focalLengthRange[1], 'focalLengthRange[1]'),
    ]
  }
  if (object.cameraRadius !== undefined)
    result.cameraRadius = nonnegative(object.cameraRadius, 'cameraRadius')
  if (object.width !== undefined)
    result.width = positiveInteger(object.width, 'width', 8192)
  if (object.height !== undefined)
    result.height = positiveInteger(object.height, 'height', 8192)
  if ((result.width ?? 48) * (result.height ?? 48) > SPATIAL_MAX_PIXELS)
    throw new SpatialError('BUDGET_EXCEEDED', '分析分辨率超限')
  return {
    options: result,
    rendererRequested:
      object.renderer === undefined
        ? false
        : booleanValue(object.renderer, 'renderer'),
  }
}

const fitFields = [
  'direction',
  'up',
  'safeMargin',
  'frameFill',
  'focalLength',
  'focalLengthRange',
] as const
const suggestTransformFields = [
  ...fitFields,
  'directions',
  'cameraRadius',
  'width',
  'height',
  'renderer',
] as const

function parseVisibilityInput(
  object: Record<string, unknown>,
  host: SpatialCommandHost,
  time: number | undefined,
  budget: Budget,
  requireIds = true,
) {
  const ids =
    object.objectIds === undefined
      ? []
      : stringList(object.objectIds, 'objectIds', 4096)
  if (requireIds && !ids.length)
    throw new SpatialError('INVALID_INPUT', '至少指定一个主体')
  const width =
    object.width === undefined
      ? 128
      : positiveInteger(object.width, 'width', 8192)
  const height =
    object.height === undefined
      ? 128
      : positiveInteger(object.height, 'height', 8192)
  if (width * height > SPATIAL_MAX_PIXELS)
    throw new SpatialError('BUDGET_EXCEEDED', '分析分辨率超限')
  const useRenderer =
    object.renderer === undefined
      ? false
      : booleanValue(object.renderer, 'renderer')
  const renderer = useRenderer ? host.renderer?.() : undefined
  if (useRenderer && !renderer)
    throw new SpatialError(
      'CAPABILITY_UNAVAILABLE',
      '当前宿主未提供 WebGL 渲染器',
    )
  const camera = resolveCamera(
    object.camera,
    (id, sampleTime) => host.camera?.(id, sampleTime),
    time,
  )
  const options: VisibilityOptions = {...budget, width, height, renderer}
  return {camera, ids, width, height, options}
}

function topologyStatus(status: string): string {
  if (status === 'placed') return 'placed'
  if (status === 'no-support') return 'NO_SUPPORT_SURFACE'
  if (status === 'unstable' || status === 'blocked') return 'NO_VALID_PLACEMENT'
  return status
}

function planStatus(raw: unknown): {
  status: string
  plans?: SpatialProposalObjectDto[]
} {
  if (Array.isArray(raw)) {
    if (!raw.length) return {status: 'NO_SOLUTION'}
    const placed = raw.filter(
      (item) =>
        item &&
        typeof item === 'object' &&
        (item as {status?: unknown}).status === 'placed',
    )
    if (placed.length === raw.length)
      return {status: 'COMPLETE', plans: raw as SpatialProposalObjectDto[]}
    return {
      status: placed.length ? 'PARTIAL' : 'NO_SOLUTION',
      ...(placed.length ? {plans: placed as SpatialProposalObjectDto[]} : {}),
    }
  }
  if (!raw || typeof raw !== 'object') return {status: 'ok'}
  const value = raw as {
    status?: unknown
    objectId?: unknown
    world?: unknown
    plans?: unknown
  }
  if (typeof value.status !== 'string') return {status: 'ok'}
  if (
    value.status === 'placed' &&
    value.objectId &&
    value.world instanceof Matrix4
  )
    return {
      status: 'placed',
      plans: [raw as SpatialProposalObjectDto],
    }
  if (
    (value.status === 'COMPLETE' || value.status === 'FOUND') &&
    Array.isArray(value.plans)
  )
    return {
      status: value.plans.length ? 'COMPLETE' : 'NO_SOLUTION',
      plans: value.plans as SpatialProposalObjectDto[],
    }
  if (value.status === 'FOUND')
    throw new SpatialError('NO_VALID_PLACEMENT', '搜索只返回候选机位')
  return {status: topologyStatus(value.status)}
}

function sameMatrix(a: Matrix4, b: Matrix4, tolerance = 1e-7) {
  return a.elements.every((value, index) => {
    const other = b.elements[index]
    return (
      Math.abs(value - other) <=
      tolerance * Math.max(1, Math.abs(value), Math.abs(other))
    )
  })
}

function objectSummary(object: SpatialObject) {
  return {
    objectId: object.id,
    type: object.type,
    geometryId: object.geometryId,
    ...(object.instanceId === undefined ? {} : {instanceId: object.instanceId}),
    ...(object.parentId === undefined ? {} : {parentId: object.parentId}),
    geometryVersion: object.geometryVersion,
    transformVersion: object.transformVersion,
    materialVersion: object.materialVersion,
    visible: object.visible,
    bounds: object.bounds,
  }
}

function buildProposal(
  capture: SpatialCaptureEnvelope,
  operation: string,
  status: 'placed' | 'COMPLETE',
  plans: readonly SpatialProposalObjectDto[],
): SpatialProposalDto {
  check(
    plans.length > 0 && plans.length <= 1024,
    'BUDGET_EXCEEDED',
    '变换数量超限',
  )
  const items = new Map(capture.items.map((item) => [item.uid, item]))
  const nodes = new Map(capture.snapshot.nodes.map((node) => [node.id, node]))
  const worlds = new Map<string, Matrix4>()
  for (const plan of plans) {
    const uid = objectId(plan.objectId)
    check(!worlds.has(uid), 'INVALID_INPUT', '空间批次包含重复对象')
    const item = items.get(uid)
    check(item, 'INVALID_INPUT', `对象不属于业务快照 ${uid}`, uid)
    check(!item.dynamic, 'UNSUPPORTED_GEOMETRY', '只允许静态业务对象', uid)
    check(item.positive, 'INVALID_TRANSFORM', '原始缩放不支持写入', uid)
    const source = Array.isArray(plan.world)
      ? plan.world
      : (plan.world as unknown as Matrix4).toArray()
    const world = matrix4(source, `plan ${uid} world`)
    worlds.set(uid, world)
  }
  function finalWorld(uid: string): Matrix4 {
    const node = nodes.get(uid)
    check(node, 'OBJECT_NOT_FOUND', `快照节点不存在 ${uid}`, uid)
    const own = worlds.get(uid)
    if (own) return own.clone()
    return node.parentId
      ? finalWorld(node.parentId).multiply(node.local)
      : node.world.clone()
  }
  const transforms: SpatialProposalTransformDto[] = []
  for (const plan of plans) {
    const uid = plan.objectId
    const item = items.get(uid)!
    const node = nodes.get(uid)!
    const world = worlds.get(uid)!
    const parent = item.parent
      ? finalWorld(item.parent).clone().invert()
      : new Matrix4()
    const local = parent.clone().multiply(world)
    const position = new Vector3()
    const rotation = new Quaternion()
    const scale = new Vector3()
    local.decompose(position, rotation, scale)
    const roundTrip = new Matrix4().compose(position, rotation, scale)
    check(
      Math.min(...scale.toArray()) > 0 &&
        local.elements.every(
          (value, index) =>
            Math.abs(value - roundTrip.elements[index]) <=
            1e-8 * Math.max(1, Math.abs(value)),
        ),
      'INVALID_TRANSFORM',
      '不支持镜像或剪切写入',
      uid,
    )
    const oldPosition = new Vector3()
    const oldRotation = new Quaternion()
    const oldScale = new Vector3()
    node.local.decompose(oldPosition, oldRotation, oldScale)
    const props: Record<string, Record<string, number>> = {}
    for (const field of ['position', 'scale'] as const) {
      const next = field === 'position' ? position : scale
      const old = field === 'position' ? oldPosition : oldScale
      for (const component of axisValues)
        if (Math.abs(next[component] - old[component]) > 1e-10)
          (props[field] ??= {})[component] = next[component]
    }
    if (1 - Math.abs(rotation.dot(oldRotation)) > 1e-14) {
      const euler = new Euler().setFromQuaternion(rotation, 'XYZ')
      props.rotation = {x: euler.x, y: euler.y, z: euler.z}
    }
    check(
      Object.keys(props).every((field) =>
        item.operations.includes(field === 'rotation' ? 'rotate' : field),
      ),
      'UNSUPPORTED_GEOMETRY',
      '场景不允许该变换',
      uid,
    )
    if (Object.keys(props).length) transforms.push({uid, props})
  }
  transforms.sort((a, b) => (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0))
  const objects: SpatialProposalObjectDto[] = plans
    .map((plan) => {
      const uid = plan.objectId
      const world = worlds.get(uid)!
      const value: SpatialProposalObjectDto = {
        objectId: uid,
        status: 'placed',
        world: world.toArray(),
      }
      if (plan.localTRS !== undefined) value.localTRS = jsonValue(plan.localTRS)
      if (typeof plan.supportId === 'string') value.supportId = plan.supportId
      if (Array.isArray(plan.supportIds))
        value.supportIds = plan.supportIds.filter(
          (id): id is string => typeof id === 'string',
        )
      if (typeof plan.precision === 'string') value.precision = plan.precision
      if (plan.collisions !== undefined)
        value.collisions = jsonValue(plan.collisions)
      return value
    })
    .sort((a, b) =>
      a.objectId < b.objectId ? -1 : a.objectId > b.objectId ? 1 : 0,
    )
  return {
    schemaVersion: SPATIAL_SCHEMA_VERSION,
    apiVersion: SPATIAL_API_VERSION,
    kind: 'spatial-proposal',
    status,
    changed: transforms.length > 0,
    operation,
    cursor: {...capture.cursor},
    ...(capture.spatialRevision === undefined
      ? {}
      : {spatialRevision: capture.spatialRevision}),
    dependencies: dependencies(capture.snapshot),
    objects,
    transforms,
  }
}

function makeProposal(
  capture: SpatialCaptureEnvelope,
  operation: string,
  raw: unknown,
): {status: string; proposal?: SpatialProposalDto} {
  const derived = planStatus(raw)
  if (
    (derived.status !== 'placed' && derived.status !== 'COMPLETE') ||
    !derived.plans
  )
    return {status: derived.status}
  return {
    status: derived.status,
    proposal: buildProposal(capture, operation, derived.status, derived.plans),
  }
}

function proposalRecord(value: unknown): Record<string, unknown> {
  return knownFields(
    value,
    [
      'schemaVersion',
      'apiVersion',
      'kind',
      'status',
      'changed',
      'operation',
      'cursor',
      'spatialRevision',
      'dependencies',
      'objects',
      'transforms',
    ],
    'proposal',
  )
}

type ProposalDependencies = ReturnType<typeof dependencies>
type ProposalMatrix = ProposalDependencies['nodes'][number]['local']

function matrixValues(value: unknown, label: string): ProposalMatrix {
  return matrix4(value, label).elements as ProposalMatrix
}

function parseProposalDependencies(value: unknown): ProposalDependencies {
  const object = knownFields(
    value,
    ['sceneId', 'sceneVersion', 'time', 'nodes', 'objects'],
    'proposal.dependencies',
  )
  if (object.sceneId !== undefined)
    nonemptyString(object.sceneId, 'proposal.dependencies.sceneId')
  const sceneVersion = nonemptyString(
    object.sceneVersion,
    'proposal.dependencies.sceneVersion',
  )
  const time = finiteNumber(object.time, 'proposal.dependencies.time')
  if (!Array.isArray(object.nodes) || object.nodes.length > 100000)
    throw new SpatialError('INVALID_INPUT', 'proposal.dependencies.nodes 无效')
  if (!Array.isArray(object.objects) || object.objects.length > 100000)
    throw new SpatialError(
      'INVALID_INPUT',
      'proposal.dependencies.objects 无效',
    )
  const nodeIds = new Set<string>()
  const nodes = object.nodes.map((entry, index) => {
    const label = `proposal.dependencies.nodes[${index}]`
    const node = knownFields(
      entry,
      ['id', 'parentId', 'manual', 'local', 'world', 'visible'],
      label,
    )
    const id = nonemptyString(node.id, `${label}.id`)
    if (nodeIds.has(id))
      throw new SpatialError('INVALID_INPUT', '提案依赖包含重复节点')
    nodeIds.add(id)
    return {
      id,
      parentId:
        node.parentId === undefined
          ? undefined
          : nonemptyString(node.parentId, `${label}.parentId`),
      manual: booleanValue(node.manual, `${label}.manual`),
      local: matrixValues(node.local, `${label}.local`),
      world: matrixValues(node.world, `${label}.world`),
      visible: booleanValue(node.visible, `${label}.visible`),
    }
  })
  const parents = new Map(nodes.map((node) => [node.id, node.parentId]))
  for (const node of nodes) {
    if (node.parentId !== undefined && !nodeIds.has(node.parentId))
      throw new SpatialError('INVALID_INPUT', '提案依赖节点父级不存在')
    const seen = new Set<string>([node.id])
    for (let parent = node.parentId; parent; parent = parents.get(parent)) {
      if (seen.has(parent))
        throw new SpatialError('INVALID_INPUT', '提案依赖层级存在循环')
      seen.add(parent)
    }
  }
  const objectIds = new Set<string>()
  const objects = object.objects.map((entry, index) => {
    const label = `proposal.dependencies.objects[${index}]`
    const item = knownFields(
      entry,
      [
        'id',
        'geometryId',
        'geometryVersion',
        'transformVersion',
        'materialVersion',
        'ancestors',
        'visible',
        'parentId',
      ],
      label,
    )
    const id = nonemptyString(item.id, `${label}.id`)
    if (objectIds.has(id))
      throw new SpatialError('INVALID_INPUT', '提案依赖包含重复对象')
    objectIds.add(id)
    const ancestors = stringList(item.ancestors, `${label}.ancestors`, 512)
    if (ancestors.some((ancestor) => !nodeIds.has(ancestor)))
      throw new SpatialError('INVALID_INPUT', '提案依赖对象祖先不存在')
    const parentId =
      item.parentId === undefined
        ? undefined
        : nonemptyString(item.parentId, `${label}.parentId`)
    if (parentId !== undefined && !nodeIds.has(parentId))
      throw new SpatialError('INVALID_INPUT', '提案依赖对象父级不存在')
    return {
      id,
      geometryId: nonemptyString(item.geometryId, `${label}.geometryId`),
      geometryVersion: nonemptyString(
        item.geometryVersion,
        `${label}.geometryVersion`,
      ),
      transformVersion: nonemptyString(
        item.transformVersion,
        `${label}.transformVersion`,
      ),
      materialVersion: nonemptyString(
        item.materialVersion,
        `${label}.materialVersion`,
      ),
      ancestors,
      visible: booleanValue(item.visible, `${label}.visible`),
      parentId,
    }
  })
  nodes.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  objects.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return {
    sceneId:
      object.sceneId === undefined ? undefined : (object.sceneId as string),
    sceneVersion,
    time,
    nodes,
    objects,
  }
}

export function parseSpatialProposal(value: unknown): SpatialProposalDto {
  const object = proposalRecord(value)
  if (
    object.schemaVersion !== SPATIAL_SCHEMA_VERSION ||
    object.apiVersion !== SPATIAL_API_VERSION ||
    object.kind !== 'spatial-proposal' ||
    (object.status !== 'placed' && object.status !== 'COMPLETE') ||
    typeof object.changed !== 'boolean' ||
    typeof object.operation !== 'string' ||
    !object.operation.trim() ||
    (typeof object.spatialRevision !== 'undefined' &&
      (typeof object.spatialRevision !== 'string' ||
        !object.spatialRevision.trim() ||
        object.spatialRevision.length > 256))
  )
    throw new SpatialError('INVALID_INPUT', '空间提案格式无效')
  nonemptyString(object.operation, 'proposal.operation')
  const cursor = knownFields(
    object.cursor,
    ['scene', 'incarnation', 'revision'],
    'proposal.cursor',
  )
  const revision = integerNumber(cursor.revision, 'proposal.cursor.revision')
  if (revision < 0)
    throw new SpatialError('INVALID_INPUT', 'proposal.cursor.revision 无效')
  const parsedCursor: SpatialCursorDto = {
    scene: nonemptyString(cursor.scene, 'proposal.cursor.scene'),
    incarnation: nonemptyString(
      cursor.incarnation,
      'proposal.cursor.incarnation',
    ),
    revision,
  }
  const parsedDependencies = parseProposalDependencies(object.dependencies)
  if (!Array.isArray(object.objects) || !object.objects.length)
    throw new SpatialError('INVALID_INPUT', 'proposal.objects 无效')
  if (object.objects.length > 1024)
    throw new SpatialError('BUDGET_EXCEEDED', 'proposal.objects 数量超限')
  const objectIds = new Set<string>()
  const objects = object.objects.map((entry, index) => {
    const label = `proposal.objects[${index}]`
    const item = knownFields(
      entry,
      [
        'objectId',
        'status',
        'world',
        'localTRS',
        'supportId',
        'supportIds',
        'precision',
        'collisions',
      ],
      label,
    )
    const uid = objectId(item.objectId, `${label}.objectId`)
    if (objectIds.has(uid))
      throw new SpatialError('INVALID_INPUT', '提案包含重复对象')
    objectIds.add(uid)
    const world = matrix4(item.world, `${label}.world`)
    const result: SpatialProposalObjectDto = {
      objectId: uid,
      status: 'placed',
      world: world.toArray(),
    }
    if (item.status !== 'placed')
      throw new SpatialError('INVALID_INPUT', '空间提案对象状态无效')
    if (item.localTRS !== undefined) result.localTRS = jsonValue(item.localTRS)
    if (item.supportId !== undefined)
      result.supportId = objectId(item.supportId, `${label}.supportId`)
    if (item.supportIds !== undefined)
      result.supportIds = stringList(
        item.supportIds,
        `${label}.supportIds`,
        4096,
      )
    if (item.precision !== undefined)
      result.precision = nonemptyString(item.precision, `${label}.precision`)
    if (item.collisions !== undefined)
      result.collisions = jsonValue(item.collisions)
    return result
  })
  if (objects.length > 1024)
    throw new SpatialError('BUDGET_EXCEEDED', 'proposal.objects 数量超限')
  if (!Array.isArray(object.transforms) || object.transforms.length > 1024)
    throw new SpatialError('INVALID_INPUT', 'proposal.transforms 无效')
  const transformIds = new Set<string>()
  const transforms = object.transforms.map((entry, index) => {
    const label = `proposal.transforms[${index}]`
    const item = knownFields(entry, ['uid', 'props'], label)
    const uid = objectId(item.uid, `${label}.uid`)
    if (transformIds.has(uid) || !objectIds.has(uid))
      throw new SpatialError('INVALID_INPUT', '提案变换与对象不一致')
    transformIds.add(uid)
    const props = plainRecord(item.props, `${label}.props`)
    const clean: Record<string, Record<string, number>> = {}
    for (const [field, axes] of Object.entries(props)) {
      if (!['position', 'rotation', 'scale'].includes(field))
        throw new SpatialError('INVALID_INPUT', `不支持的空间属性 ${field}`)
      const values = knownFields(axes, axisValues, `${label}.props.${field}`)
      if (!Object.keys(values).length)
        throw new SpatialError('INVALID_INPUT', '空间属性 patch 不得为空')
      clean[field] = Object.fromEntries(
        Object.entries(values).map(([key, value]) => [
          key,
          finiteNumber(value, `${label}.props.${field}.${key}`),
        ]),
      )
    }
    if (!Object.keys(clean).length)
      throw new SpatialError('INVALID_INPUT', '空间变换 patch 不得为空')
    return {uid, props: clean}
  })
  if (object.changed !== transforms.length > 0)
    throw new SpatialError('INVALID_INPUT', '提案 changed 与 transforms 不一致')
  objects.sort((a, b) =>
    a.objectId < b.objectId ? -1 : a.objectId > b.objectId ? 1 : 0,
  )
  transforms.sort((a, b) => (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0))
  return {
    schemaVersion: SPATIAL_SCHEMA_VERSION,
    apiVersion: SPATIAL_API_VERSION,
    kind: 'spatial-proposal',
    status: object.status,
    changed: object.changed,
    operation: object.operation,
    cursor: parsedCursor,
    ...(typeof object.spatialRevision === 'string'
      ? {spatialRevision: object.spatialRevision}
      : {}),
    dependencies: parsedDependencies,
    objects,
    transforms,
  }
}

function patchedLocal(
  local: Matrix4,
  props: SpatialProposalTransformDto['props'],
): Matrix4 {
  const position = new Vector3()
  const rotation = new Quaternion()
  const scale = new Vector3()
  local.decompose(position, rotation, scale)
  const decomposed = new Matrix4().compose(position, rotation, scale)
  check(
    local.elements.every(
      (value, index) =>
        Math.abs(value - decomposed.elements[index]) <=
        1e-8 *
          Math.max(1, Math.abs(value), Math.abs(decomposed.elements[index])),
    ),
    'INVALID_TRANSFORM',
    '当前对象变换包含剪切，无法写入局部变换',
  )
  const euler = new Euler().setFromQuaternion(rotation, 'XYZ')
  for (const [field, axes] of Object.entries(props)) {
    if (field === 'position')
      for (const [component, value] of Object.entries(axes))
        position[component as Axis] = value
    else if (field === 'scale')
      for (const [component, value] of Object.entries(axes))
        scale[component as Axis] = value
    else
      for (const [component, value] of Object.entries(axes))
        euler[component as Axis] = value
  }
  rotation.setFromEuler(euler)
  check(
    Math.min(...scale.toArray()) > 0,
    'INVALID_TRANSFORM',
    '空间提案不支持镜像或非正缩放',
  )
  const next = new Matrix4().compose(position, rotation, scale)
  validMatrix(next)
  return next
}

export function assertSpatialProposalFresh(
  proposal: SpatialProposalDto,
  capture: SpatialCaptureEnvelope,
) {
  if (
    proposal.cursor.scene !== capture.cursor.scene ||
    proposal.cursor.incarnation !== capture.cursor.incarnation ||
    proposal.cursor.revision !== capture.cursor.revision
  )
    throw new SpatialError('STALE_SNAPSHOT', '场景版本已变化')
  if (
    proposal.spatialRevision !== capture.spatialRevision &&
    (proposal.spatialRevision !== undefined ||
      capture.spatialRevision !== undefined)
  )
    throw new SpatialError('STALE_SNAPSHOT', '空间资源版本已变化')
  assertFresh(proposal.dependencies, capture.snapshot)
  const items = new Map(capture.items.map((item) => [item.uid, item]))
  const nodes = new Map(capture.snapshot.nodes.map((node) => [node.id, node]))
  const patches = new Map(
    proposal.transforms.map((transform) => [transform.uid, transform.props]),
  )
  const matrices = new Map(
    proposal.objects.map((item) => [item.objectId, matrix4(item.world)]),
  )
  check(
    matrices.size === proposal.objects.length &&
      patches.size === proposal.transforms.length &&
      proposal.changed === proposal.transforms.length > 0 &&
      [...patches.keys()].every((uid) => matrices.has(uid)) &&
      proposal.transforms.every((transform) =>
        proposal.objects.some((object) => object.objectId === transform.uid),
      ),
    'INVALID_INPUT',
    '提案对象与变换不一致',
  )
  for (const [uid, props] of patches) {
    const item = items.get(uid)
    check(item, 'OBJECT_NOT_FOUND', `提案对象不存在 ${uid}`, uid)
    check(!item.dynamic, 'UNSUPPORTED_GEOMETRY', '动态对象不可写入', uid)
    check(item.positive, 'INVALID_TRANSFORM', '原始缩放不支持写入', uid)
    const fields = Object.keys(props)
    check(
      fields.every((field) =>
        item.operations.includes(field === 'rotation' ? 'rotate' : field),
      ),
      'UNSUPPORTED_GEOMETRY',
      '场景不允许该变换',
      uid,
    )
  }
  const local = new Map<string, Matrix4>()
  for (const [uid, props] of patches) {
    const node = nodes.get(uid)
    check(node, 'OBJECT_NOT_FOUND', `快照节点不存在 ${uid}`, uid)
    const next = patchedLocal(node.local, props)
    local.set(uid, next)
  }
  function world(uid: string): Matrix4 {
    const node = nodes.get(uid)
    check(node, 'OBJECT_NOT_FOUND', `快照节点不存在 ${uid}`, uid)
    const localMatrix = local.get(uid) ?? node.local
    return node.parentId
      ? world(node.parentId).multiply(localMatrix)
      : localMatrix.clone()
  }
  for (const [uid, matrix] of matrices) {
    const node = nodes.get(uid)
    check(node, 'OBJECT_NOT_FOUND', `快照节点不存在 ${uid}`, uid)
    check(
      sameMatrix(world(uid), matrix),
      'INVALID_TRANSFORM',
      '提案世界矩阵与局部变换不一致',
      uid,
    )
  }
}

async function indexFor(
  host: SpatialCommandHost,
  capture: SpatialCaptureEnvelope,
  budget: Budget,
): Promise<SpatialIndex> {
  return host.createIndex
    ? await host.createIndex(capture.snapshot, budget)
    : createSpatialIndex(capture.snapshot)
}

async function runWithCapture<T>(
  host: SpatialCommandHost,
  request: {
    expectedRevision?: number
    time?: number
    budget: Budget
  },
  context: SpatialCommandContext,
  run: (index: SpatialIndex, capture: SpatialCaptureEnvelope) => Promise<T> | T,
): Promise<T> {
  check(!context.signal?.aborted, 'ABORTED', '空间计算已取消')
  const capture = await host.capture({
    ...request,
    budget: {...request.budget, signal: context.signal},
  })
  assertCaptureRevision(capture, request.expectedRevision)
  check(!context.signal?.aborted, 'ABORTED', '空间计算已取消')
  const index = await indexFor(host, capture, request.budget)
  try {
    return await run(index, capture)
  } finally {
    index.dispose()
  }
}

function resultEnvelope(
  command: SpatialCommandName,
  capture: SpatialCaptureEnvelope,
  operation: string,
  raw: unknown,
  status?: string,
  proposal?: SpatialProposalDto,
): SpatialCommandResult {
  const derived = status ?? planStatus(raw).status
  return {
    schemaVersion: SPATIAL_SCHEMA_VERSION,
    apiVersion: SPATIAL_API_VERSION,
    command,
    operation,
    status: derived,
    revision: capture.cursor.revision,
    snapshot: snapshotSummary(capture),
    precision: collectPrecision(raw),
    result: jsonValue(raw) as SpatialJsonValue,
    ...(proposal ? {proposal} : {}),
  }
}

export function createSpatialCommandEngine(host: SpatialCommandHost) {
  async function query(
    args: unknown,
    context: SpatialCommandContext = {},
  ): Promise<SpatialCommandResult> {
    const request = parseRequestEnvelope(args, 'spatial.query', context.signal)
    assertOperation(request.operation, 'query')
    const {operation, input, time, budget} = request
    return runWithCapture(
      host,
      {
        expectedRevision: request.expectedRevision,
        time,
        budget,
      },
      context,
      async (index, capture) => {
        const spatial = createSpatialQuery(index)
        const detector = createCollisionDetector(index)
        const camera = createCameraAnalyzer(index)
        const layout = createLayoutSolver(index)
        let raw: unknown
        let status: string | undefined = 'ok'
        switch (operation) {
          case 'getBounds':
          case 'getWorldBounds':
          case 'getCombinedBounds': {
            if (operation === 'getCombinedBounds') {
              const fields = knownFields(input, ['objectIds'], operation)
              const ids = stringList(fields.objectIds, 'objectIds', 4096)
              if (!ids.length)
                throw new SpatialError('INVALID_INPUT', 'objectIds 不得为空')
              raw = spatial.getCombinedBounds(ids)
            } else {
              const fields = knownFields(input, ['objectId'], operation)
              const id = objectId(fields.objectId)
              raw =
                operation === 'getBounds'
                  ? spatial.getBounds(id)
                  : spatial.getWorldBounds(id)
            }
            break
          }
          case 'bounds': {
            const fields = knownFields(
              input,
              ['objectId', 'objectIds', 'mode'],
              operation,
            )
            const mode = fields.mode ?? 'world'
            if (mode !== 'local' && mode !== 'world' && mode !== 'combined')
              throw new SpatialError('INVALID_INPUT', 'bounds.mode 无效')
            if (mode === 'combined') {
              const ids = stringList(fields.objectIds, 'objectIds', 4096)
              if (!ids.length)
                throw new SpatialError('INVALID_INPUT', 'objectIds 不得为空')
              raw = spatial.getCombinedBounds(ids)
            } else {
              const id = objectId(fields.objectId)
              raw =
                mode === 'local'
                  ? spatial.getBounds(id)
                  : spatial.getWorldBounds(id)
            }
            break
          }
          case 'raycast':
          case 'raycastAll': {
            const fields = knownFields(input, ['ray', 'options'], operation)
            const options = {
              ...parseQueryOptions(fields.options),
              ...budget,
            }
            const value = ray(fields.ray, 'ray')
            raw =
              operation === 'raycast'
                ? spatial.raycast(value, options)
                : spatial.raycastAll(value, options)
            break
          }
          case 'raycastBatch': {
            const fields = knownFields(input, ['rays', 'options'], operation)
            if (
              !Array.isArray(fields.rays) ||
              !fields.rays.length ||
              fields.rays.length > 100000
            )
              throw new SpatialError('INVALID_INPUT', 'rays 数量无效')
            raw = spatial.raycastBatch(
              fields.rays.map((value, index) => ray(value, `rays[${index}]`)),
              {...parseQueryOptions(fields.options), ...budget},
            )
            break
          }
          case 'closestPoint': {
            const fields = knownFields(input, ['objectId', 'point'], operation)
            raw = spatial.closestPoint(
              objectId(fields.objectId),
              vec3(fields.point, 'point'),
              budget,
            )
            break
          }
          case 'nearestObject':
          case 'nearestObjects': {
            const fields = knownFields(input, ['point', 'options'], operation)
            const point = vec3(fields.point, 'point')
            const options = {
              ...parseQueryOptions(fields.options),
              ...budget,
            }
            raw =
              operation === 'nearestObject'
                ? spatial.nearestObject(point, options)
                : spatial.nearestObjects(point, options)
            break
          }
          case 'distanceBetween': {
            const fields = knownFields(input, ['a', 'b'], operation)
            raw = spatial.distanceBetween(
              objectId(fields.a, 'a'),
              objectId(fields.b, 'b'),
              budget,
            )
            break
          }
          case 'distanceToSurface': {
            const fields = knownFields(input, ['objectId', 'point'], operation)
            raw = spatial.distanceToSurface(
              objectId(fields.objectId),
              vec3(fields.point, 'point'),
              budget,
            )
            break
          }
          case 'queryBox':
          case 'findObjectsInRegion': {
            const fields = knownFields(input, ['box', 'options'], operation)
            raw = spatial
              .queryBox(box3(fields.box, 'box'), {
                ...parseQueryOptions(fields.options),
                ...budget,
              })
              .map(objectSummary)
            break
          }
          case 'querySphere': {
            const fields = knownFields(input, ['sphere', 'options'], operation)
            raw = spatial
              .querySphere(sphere(fields.sphere, 'sphere'), {
                ...parseQueryOptions(fields.options),
                ...budget,
              })
              .map(objectSummary)
            break
          }
          case 'queryRadius': {
            const fields = knownFields(
              input,
              ['point', 'radius', 'options'],
              operation,
            )
            raw = spatial
              .queryRadius(
                vec3(fields.point, 'point'),
                nonnegative(fields.radius, 'radius'),
                {...parseQueryOptions(fields.options), ...budget},
              )
              .map(objectSummary)
            break
          }
          case 'findObjectsInDirection': {
            const fields = knownFields(
              input,
              ['origin', 'direction', 'options'],
              operation,
            )
            raw = spatial.findObjectsInDirection(
              vec3(fields.origin, 'origin'),
              vec3(fields.direction, 'direction'),
              {...parseQueryOptions(fields.options), ...budget},
            )
            break
          }
          case 'intersects': {
            const fields = knownFields(input, ['a', 'b'], operation)
            raw = spatial.intersects(
              objectId(fields.a, 'a'),
              objectId(fields.b, 'b'),
              budget,
            )
            break
          }
          case 'containsPoint': {
            const fields = knownFields(input, ['objectId', 'point'], operation)
            raw = spatial.containsPoint(
              objectId(fields.objectId),
              vec3(fields.point, 'point'),
              budget,
            )
            break
          }
          case 'containsObject': {
            const fields = knownFields(input, ['outer', 'inner'], operation)
            raw = spatial.containsObject(
              objectId(fields.outer, 'outer'),
              objectId(fields.inner, 'inner'),
              budget,
            )
            break
          }
          case 'checkCollision':
          case 'collision': {
            const fields = knownFields(
              input,
              ['a', 'b', 'globalMinimum', 'refineDirection'],
              operation,
            )
            const options: PairOptions & Budget = {...budget}
            if (
              fields.globalMinimum !== undefined &&
              fields.refineDirection !== undefined
            )
              throw new SpatialError(
                'INVALID_INPUT',
                'globalMinimum 与 refineDirection 互斥',
              )
            if (fields.globalMinimum !== undefined)
              options.globalMinimum = booleanValue(
                fields.globalMinimum,
                'globalMinimum',
              )
            if (fields.refineDirection !== undefined)
              options.refineDirection = vec3(
                fields.refineDirection,
                'refineDirection',
              )
            raw = detector.checkCollision(
              objectId(fields.a, 'a'),
              objectId(fields.b, 'b'),
              options,
            )
            break
          }
          case 'checkCollisions':
          case 'collisions': {
            const fields = knownFields(input, ['pairs', 'options'], operation)
            const options = {
              ...parseCollisionOptions(fields.options),
              ...budget,
            }
            if (fields.pairs !== undefined) {
              if (!Array.isArray(fields.pairs) || fields.pairs.length > 100000)
                throw new SpatialError('INVALID_INPUT', 'pairs 数量无效')
              raw = detector.checkCollisions(
                fields.pairs.map((pair, index) => {
                  if (!Array.isArray(pair) || pair.length !== 2)
                    throw new SpatialError(
                      'INVALID_INPUT',
                      `pairs[${index}] 必须是对象对`,
                    )
                  return [
                    objectId(pair[0], `pairs[${index}][0]`),
                    objectId(pair[1], `pairs[${index}][1]`),
                  ] as const
                }),
                options,
              )
            } else raw = detector.checkCollisions(options)
            break
          }
          case 'findOverlaps':
          case 'overlaps':
          case 'findIntersections':
          case 'intersections': {
            const fields = knownFields(
              input,
              ['objectId', 'options'],
              operation,
            )
            const options = {
              ...parseCollisionOptions(fields.options),
              ...budget,
            }
            if (operation === 'overlaps' || operation === 'findOverlaps') {
              raw =
                fields.objectId === undefined
                  ? detector.findOverlaps(options)
                  : detector.findOverlaps(objectId(fields.objectId), options)
            } else {
              raw =
                fields.objectId === undefined
                  ? detector.findIntersections(options)
                  : detector.findIntersections(
                      objectId(fields.objectId),
                      options,
                    )
            }
            break
          }
          case 'checkClearance':
          case 'clearance': {
            const fields = knownFields(
              input,
              ['clearance', 'objectId', 'pairs', 'options'],
              operation,
            )
            const clearance = nonnegative(fields.clearance, 'clearance')
            const options = {
              ...parseCollisionOptions(fields.options),
              ...budget,
            }
            if (fields.pairs !== undefined) {
              if (!Array.isArray(fields.pairs) || fields.pairs.length > 100000)
                throw new SpatialError('INVALID_INPUT', 'pairs 数量无效')
              raw = fields.pairs.flatMap((pair, index) => {
                if (!Array.isArray(pair) || pair.length !== 2)
                  throw new SpatialError(
                    'INVALID_INPUT',
                    `pairs[${index}] 必须是对象对`,
                  )
                return detector.checkClearance(
                  objectId(pair[0], `pairs[${index}][0]`),
                  objectId(pair[1], `pairs[${index}][1]`),
                  clearance,
                  budget,
                )
              })
            } else if (fields.objectId !== undefined)
              raw = detector.checkClearance(
                objectId(fields.objectId),
                clearance,
                options,
              )
            else raw = detector.checkClearance(clearance, options)
            break
          }
          case 'validateTransform': {
            const fields = knownFields(
              input,
              ['objectId', 'world', 'clearance', 'options'],
              operation,
            )
            const collisionOptions = parseCollisionOptions(fields.options)
            raw = detector.validateTransform(
              objectId(fields.objectId),
              matrix4(fields.world, 'world'),
              {
                ...collisionOptions,
                ...budget,
                ...(fields.clearance === undefined
                  ? {}
                  : {
                      clearance: nonnegative(fields.clearance, 'clearance'),
                    }),
              },
            )
            break
          }
          case 'projectPoint': {
            const fields = knownFields(input, ['camera', 'point'], operation)
            raw = camera.projectPoint(
              resolveCamera(
                fields.camera,
                (id, sampleTime) => host.camera?.(id, sampleTime),
                time,
              ),
              vec3(fields.point, 'point'),
            )
            break
          }
          case 'unprojectPoint': {
            const fields = knownFields(input, ['camera', 'ndc'], operation)
            raw = camera.unprojectPoint(
              resolveCamera(
                fields.camera,
                (id, sampleTime) => host.camera?.(id, sampleTime),
                time,
              ),
              vec3(fields.ndc, 'ndc'),
            )
            break
          }
          case 'screenRay': {
            const fields = knownFields(input, ['camera', 'ndc'], operation)
            raw = camera.screenRay(
              resolveCamera(
                fields.camera,
                (id, sampleTime) => host.camera?.(id, sampleTime),
                time,
              ),
              vec2(fields.ndc, 'ndc'),
            )
            break
          }
          case 'getScreenBounds':
          case 'screenBounds': {
            const fields = knownFields(
              input,
              ['camera', 'objectIds'],
              operation,
            )
            const ids = stringList(fields.objectIds, 'objectIds', 4096)
            if (!ids.length)
              throw new SpatialError('INVALID_INPUT', 'objectIds 不得为空')
            raw = camera.getScreenBounds(
              resolveCamera(
                fields.camera,
                (id, sampleTime) => host.camera?.(id, sampleTime),
                time,
              ),
              ids,
            )
            break
          }
          case 'isInFrustum': {
            const fields = knownFields(input, ['camera', 'objectId'], operation)
            raw = camera.isInFrustum(
              resolveCamera(
                fields.camera,
                (id, sampleTime) => host.camera?.(id, sampleTime),
                time,
              ),
              objectId(fields.objectId),
            )
            break
          }
          case 'analyzeVisibility':
          case 'visibility':
          case 'analyzeOcclusion':
          case 'occlusion': {
            const fields = knownFields(
              input,
              ['camera', 'objectIds', 'width', 'height', 'renderer'],
              operation,
            )
            const value = parseVisibilityInput(fields, host, time, budget)
            raw = camera.analyzeVisibility(
              value.camera,
              value.ids,
              value.options,
            )
            break
          }
          case 'measureScreenCoverage':
          case 'screenCoverage': {
            const fields = knownFields(
              input,
              ['camera', 'objectId', 'width', 'height', 'renderer'],
              operation,
            )
            const id = objectId(fields.objectId)
            const value = parseVisibilityInput(
              {...fields, objectIds: [id]},
              host,
              time,
              budget,
            )
            raw = camera.measureScreenCoverage(value.camera, id, value.options)
            break
          }
          case 'findOccluders':
          case 'occluders': {
            const fields = knownFields(
              input,
              ['camera', 'objectId', 'width', 'height', 'renderer'],
              operation,
            )
            const id = objectId(fields.objectId)
            const value = parseVisibilityInput(
              {...fields, objectIds: [id]},
              host,
              time,
              budget,
            )
            raw = camera.findOccluders(value.camera, id, value.options)
            break
          }
          case 'composition': {
            const fields = knownFields(
              input,
              [
                'camera',
                'objectIds',
                'safeMargin',
                'front',
                'width',
                'height',
                'renderer',
              ],
              operation,
            )
            const value = parseVisibilityInput(fields, host, time, budget)
            const front =
              fields.front === undefined
                ? undefined
                : Object.fromEntries(
                    Object.entries(plainRecord(fields.front, 'front')).map(
                      ([id, point]) => [id, vec3(point, `front.${id}`)],
                    ),
                  )
            raw = camera.analyzeComposition(value.camera, value.ids, {
              ...value.options,
              safeMargin:
                fields.safeMargin === undefined
                  ? undefined
                  : finiteNumber(fields.safeMargin, 'safeMargin'),
              front,
            })
            break
          }
          case 'diagnostics': {
            const fields = knownFields(input, ['options', 'cameras'], operation)
            const optionsObject =
              fields.options === undefined
                ? {}
                : plainRecord(fields.options, 'options')
            const known = knownFields(
              optionsObject,
              [
                'include',
                'exclude',
                'clearance',
                'tolerance',
                'allowed',
                'supports',
                'reserved',
                'occlusionThreshold',
                'severity',
              ],
              'options',
            )
            const diagnostics: DiagnosticOptions = {
              ...budget,
              include: optionalStringList(known, 'include', 100000),
              exclude: optionalStringList(known, 'exclude', 100000),
            }
            for (const key of [
              'clearance',
              'tolerance',
              'occlusionThreshold',
            ] as const)
              if (known[key] !== undefined)
                diagnostics[key] = nonnegative(known[key], key)
            const pairs = (value: unknown, label: string) => {
              if (!Array.isArray(value) || value.length > 100000)
                throw new SpatialError('INVALID_INPUT', `${label} 数量无效`)
              return value.map((pair, index) => {
                if (!Array.isArray(pair) || pair.length !== 2)
                  throw new SpatialError(
                    'INVALID_INPUT',
                    `${label}[${index}] 必须是对象对`,
                  )
                return [
                  objectId(pair[0], `${label}[${index}][0]`),
                  objectId(pair[1], `${label}[${index}][1]`),
                ] as const
              })
            }
            if (known.allowed !== undefined)
              diagnostics.allowed = pairs(known.allowed, 'allowed')
            if (known.supports !== undefined)
              diagnostics.supports = pairs(known.supports, 'supports')
            if (known.reserved !== undefined) {
              if (
                !Array.isArray(known.reserved) ||
                known.reserved.length > 10000
              )
                throw new SpatialError('INVALID_INPUT', 'reserved 数量无效')
              diagnostics.reserved = known.reserved.map((value, index) =>
                box3(value, `reserved[${index}]`),
              )
            }
            if (known.severity !== undefined) {
              const severity = plainRecord(known.severity, 'severity')
              diagnostics.severity = Object.fromEntries(
                Object.entries(severity).map(([key, value]) => {
                  if (
                    value !== 'error' &&
                    value !== 'warning' &&
                    value !== 'info'
                  )
                    throw new SpatialError('INVALID_INPUT', 'severity 值无效')
                  return [key, value]
                }),
              ) as DiagnosticOptions['severity']
            }
            if (fields.cameras !== undefined) {
              if (!Array.isArray(fields.cameras) || fields.cameras.length > 128)
                throw new SpatialError('INVALID_INPUT', 'cameras 数量无效')
              diagnostics.cameras = fields.cameras.map((entry, index) => {
                const cameraEntry = knownFields(
                  entry,
                  ['camera', 'targets', 'visibility'],
                  `cameras[${index}]`,
                )
                const targets = stringList(
                  cameraEntry.targets,
                  `cameras[${index}].targets`,
                  4096,
                )
                const visibility =
                  cameraEntry.visibility === undefined
                    ? undefined
                    : knownFields(
                        cameraEntry.visibility,
                        ['width', 'height', 'renderer'],
                        `cameras[${index}].visibility`,
                      )
                const useRenderer =
                  visibility?.renderer === undefined
                    ? false
                    : booleanValue(
                        visibility.renderer,
                        `cameras[${index}].visibility.renderer`,
                      )
                const pixel = useRenderer ? host.renderer?.() : undefined
                if (useRenderer && !pixel)
                  throw new SpatialError(
                    'CAPABILITY_UNAVAILABLE',
                    '当前宿主未提供 WebGL 渲染器',
                  )
                const width =
                  visibility?.width === undefined
                    ? 128
                    : positiveInteger(
                        visibility.width,
                        `cameras[${index}].visibility.width`,
                        8192,
                      )
                const height =
                  visibility?.height === undefined
                    ? 128
                    : positiveInteger(
                        visibility.height,
                        `cameras[${index}].visibility.height`,
                        8192,
                      )
                if (visibility && width * height > SPATIAL_MAX_PIXELS)
                  throw new SpatialError('BUDGET_EXCEEDED', '分析分辨率超限')
                return {
                  camera: resolveCamera(
                    cameraEntry.camera,
                    (id, sampleTime) => host.camera?.(id, sampleTime),
                    time,
                  ),
                  targets,
                  visibility: visibility
                    ? {
                        ...budget,
                        width,
                        height,
                        renderer: pixel,
                      }
                    : undefined,
                }
              })
            }
            raw = createSpatialDiagnostics(index).analyze(diagnostics)
            break
          }
          case 'findFreeSpace':
          case 'findPlacementCandidates':
          case 'findAvailableSurface': {
            const fields = knownFields(
              input,
              [
                'objectId',
                'dimensions',
                'region',
                'supportId',
                'exclude',
                'clearance',
                'rotations',
                'step',
                'maxCandidates',
                'limit',
                'reserved',
                'mode',
                'center',
                'radius',
              ],
              operation,
            )
            const options = parseSearchOptions(
              fields,
              budget,
              operation === 'findFreeSpace'
                ? 'free'
                : operation === 'findAvailableSurface'
                  ? 'surface'
                  : 'candidates',
            )
            const target =
              fields.objectId === undefined
                ? vec3(fields.dimensions, 'dimensions')
                : objectId(fields.objectId)
            const search = layout.findPlacementCandidates(target, options)
            raw = search
            status = search.status
            break
          }
          case 'cameraTimeline': {
            const fields = knownFields(
              input,
              [
                'camera',
                'objectIds',
                'start',
                'end',
                'step',
                'width',
                'height',
                'renderer',
                'maxSamples',
                'occlusionThreshold',
                'obstacleDistance',
              ],
              operation,
            )
            const ids = stringList(fields.objectIds, 'objectIds', 4096)
            const width =
              fields.width === undefined
                ? 128
                : positiveInteger(fields.width, 'width', 8192)
            const height =
              fields.height === undefined
                ? 128
                : positiveInteger(fields.height, 'height', 8192)
            if (width * height > SPATIAL_MAX_PIXELS)
              throw new SpatialError('BUDGET_EXCEEDED', '分析分辨率超限')
            const useRenderer =
              fields.renderer === undefined
                ? false
                : booleanValue(fields.renderer, 'renderer')
            const renderer = useRenderer ? host.renderer?.() : undefined
            if (useRenderer && !renderer)
              throw new SpatialError(
                'CAPABILITY_UNAVAILABLE',
                '当前宿主未提供 WebGL 渲染器',
              )
            const timelineIndexes: SpatialIndex[] = []
            try {
              raw = await analyzeCameraTimeline({
                ...budget,
                width,
                height,
                renderer,
                start: finiteNumber(fields.start, 'start'),
                end: finiteNumber(fields.end, 'end'),
                step: finiteNumber(fields.step, 'step'),
                subjectIds: ids,
                maxSamples:
                  fields.maxSamples === undefined
                    ? 240
                    : positiveInteger(fields.maxSamples, 'maxSamples', 10000),
                occlusionThreshold:
                  fields.occlusionThreshold === undefined
                    ? undefined
                    : nonnegative(
                        fields.occlusionThreshold,
                        'occlusionThreshold',
                      ),
                obstacleDistance:
                  fields.obstacleDistance === undefined
                    ? undefined
                    : nonnegative(fields.obstacleDistance, 'obstacleDistance'),
                signal: context.signal,
                async sample(sampleTime, signal) {
                  const sampleCapture = await host.capture({
                    time: sampleTime,
                    budget: {...budget, signal},
                  })
                  const sampleIndex = await indexFor(
                    host,
                    sampleCapture,
                    budget,
                  )
                  timelineIndexes.push(sampleIndex)
                  return {
                    camera: resolveCamera(
                      fields.camera,
                      (id) => host.camera?.(id, sampleTime),
                      sampleTime,
                    ),
                    index: sampleIndex,
                  }
                },
              })
            } finally {
              for (const timelineIndex of timelineIndexes)
                timelineIndex.dispose()
            }
            break
          }
          default:
            throw new SpatialError('INVALID_INPUT', '未知查询操作')
        }
        return resultEnvelope('spatial.query', capture, operation, raw, status)
      },
    )
  }

  async function solve(
    args: unknown,
    context: SpatialCommandContext = {},
  ): Promise<SpatialCommandResult> {
    const request = parseRequestEnvelope(args, 'spatial.solve', context.signal)
    assertOperation(request.operation, 'solve')
    const {operation, input, time, budget} = request
    return runWithCapture(
      host,
      {
        expectedRevision: request.expectedRevision,
        time,
        budget,
      },
      context,
      async (index, capture) => {
        const placements = createPlacementSolver(index)
        const layout = createLayoutSolver(index)
        const camera = createCameraAnalyzer(index)
        let raw: unknown
        switch (operation) {
          case 'findGround': {
            const fields = knownFields(
              input,
              ['point', ...groundFields],
              operation,
            )
            if (fields.point === undefined)
              throw new SpatialError('INVALID_INPUT', 'findGround 需要 point')
            raw = placements.findGround(
              vec3(fields.point, 'point'),
              surfaceOptions(fields, 'placement'),
            )
            break
          }
          case 'dropToGround':
          case 'placeOnSurface': {
            const fields = knownFields(input, placementFields, operation)
            const id = objectId(fields.objectId)
            const options = surfaceOptions(fields, 'placement')
            raw =
              operation === 'dropToGround'
                ? placements.dropToGround(id, options)
                : placements.placeOnSurface(id, options)
            break
          }
          case 'snapToSurface':
          case 'snapToVertex':
          case 'snapToEdge':
          case 'snapToFace': {
            const fields = knownFields(input, snapFields, operation)
            const id = objectId(fields.objectId)
            const options = surfaceOptions(fields, 'snap')
            raw =
              operation === 'snapToSurface'
                ? placements.snapToSurface(id, options)
                : operation === 'snapToVertex'
                  ? placements.snapToVertex(id, options)
                  : operation === 'snapToEdge'
                    ? placements.snapToEdge(id, options)
                    : placements.snapToFace(id, options)
            break
          }
          case 'alignToNormal': {
            const fields = knownFields(input, snapFields, operation)
            raw = placements.alignToNormal(
              objectId(fields.objectId),
              surfaceOptions(fields, 'snap'),
            )
            break
          }
          case 'placeAgainstWall': {
            const fields = knownFields(input, wallFields, operation)
            const options = surfaceOptions(
              fields,
              'wall',
            ) as WallPlacementOptions
            if (fields.maxUp !== undefined)
              options.maxUp = finiteNumber(fields.maxUp, 'maxUp')
            if (fields.localForward !== undefined)
              options.localForward = vec3(fields.localForward, 'localForward')
            if (fields.facing !== undefined) {
              if (fields.facing !== 'front' && fields.facing !== 'back')
                throw new SpatialError('INVALID_INPUT', 'facing 无效')
              options.facing = fields.facing
            }
            if (fields.autoRotate !== undefined)
              options.autoRotate = booleanValue(fields.autoRotate, 'autoRotate')
            raw = placements.placeAgainstWall(
              objectId(fields.objectId),
              options,
            )
            break
          }
          case 'alignObjects': {
            const fields = knownFields(
              input,
              [
                'objectIds',
                'axis',
                'anchor',
                'fixedIds',
                'space',
                'referenceId',
                'exclude',
                'clearance',
                'includeHidden',
              ],
              operation,
            )
            const ids = stringList(fields.objectIds, 'objectIds', 512)
            const options: AlignmentOptions = {
              ...arrangementOptions(fields),
              ...budget,
              axis: axis(fields.axis),
            }
            if (fields.anchor !== undefined) {
              if (
                fields.anchor !== 'min' &&
                fields.anchor !== 'center' &&
                fields.anchor !== 'max'
              )
                throw new SpatialError('INVALID_INPUT', 'anchor 无效')
              options.anchor = fields.anchor
            }
            raw = placements.alignObjects(ids, options)
            break
          }
          case 'distributeObjects': {
            const fields = knownFields(
              input,
              [
                'objectIds',
                'axis',
                'mode',
                'fixedIds',
                'space',
                'referenceId',
                'exclude',
                'clearance',
                'includeHidden',
              ],
              operation,
            )
            const options: DistributionOptions = {
              ...arrangementOptions(fields),
              ...budget,
              axis: axis(fields.axis),
            }
            if (fields.mode !== undefined) {
              if (fields.mode !== 'center' && fields.mode !== 'edge')
                throw new SpatialError('INVALID_INPUT', 'mode 无效')
              options.mode = fields.mode
            }
            raw = placements.distributeObjects(
              stringList(fields.objectIds, 'objectIds', 512),
              options,
            )
            break
          }
          case 'spaceObjects': {
            const fields = knownFields(
              input,
              [
                'objectIds',
                'axis',
                'spacing',
                'mode',
                'fixedIds',
                'space',
                'referenceId',
                'exclude',
                'clearance',
                'includeHidden',
              ],
              operation,
            )
            const options: SpacingOptions = {
              ...arrangementOptions(fields),
              ...budget,
              axis: axis(fields.axis),
              spacing: nonnegative(fields.spacing, 'spacing'),
            }
            if (fields.mode !== undefined) {
              if (fields.mode !== 'center' && fields.mode !== 'edge')
                throw new SpatialError('INVALID_INPUT', 'mode 无效')
              options.mode = fields.mode
            }
            raw = placements.spaceObjects(
              stringList(fields.objectIds, 'objectIds', 512),
              options,
            )
            break
          }
          case 'arrangeGrid': {
            const fields = knownFields(
              input,
              [
                'objectIds',
                'columns',
                'axes',
                'spacing',
                'cellSize',
                'origin',
                'fixedIds',
                'space',
                'referenceId',
                'exclude',
                'clearance',
                'includeHidden',
              ],
              operation,
            )
            const options: GridOptions = {
              ...arrangementOptions(fields),
              ...budget,
              columns: positiveInteger(fields.columns, 'columns', 512),
            }
            if (fields.axes !== undefined) {
              if (!Array.isArray(fields.axes) || fields.axes.length !== 2)
                throw new SpatialError('INVALID_INPUT', 'axes 需要两个轴')
              options.axes = [
                axis(fields.axes[0], 'axes[0]'),
                axis(fields.axes[1], 'axes[1]'),
              ]
            }
            if (fields.spacing !== undefined)
              options.spacing = vec3(fields.spacing, 'spacing')
            if (fields.cellSize !== undefined)
              options.cellSize = vec3(fields.cellSize, 'cellSize')
            if (fields.origin !== undefined)
              options.origin = vec3(fields.origin, 'origin')
            raw = placements.arrangeGrid(
              stringList(fields.objectIds, 'objectIds', 512),
              options,
            )
            break
          }
          case 'solveLayout': {
            const fields = knownFields(
              input,
              [
                'objectIds',
                'region',
                'supportId',
                'exclude',
                'clearance',
                'rotations',
                'step',
                'maxCandidates',
                'limit',
                'reserved',
                'mode',
                'center',
                'radius',
                'fixed',
              ],
              operation,
            )
            const options = parseSearchOptions(fields, budget, 'layout')
            raw = layout.solveLayout(
              stringList(fields.objectIds, 'objectIds', 512),
              options as SearchOptions & {fixed?: readonly string[]},
            )
            break
          }
          case 'fitCameraToObjects':
          case 'suggestCameraDistance': {
            const fields = knownFields(
              input,
              ['camera', 'objectIds', ...fitFields],
              operation,
            )
            const source = resolveCamera(
              fields.camera,
              (id, sampleTime) => host.camera?.(id, sampleTime),
              time,
            )
            const ids = stringList(fields.objectIds, 'objectIds', 4096)
            const {options} = parseCameraFitOptions(fields)
            raw =
              operation === 'fitCameraToObjects'
                ? camera.fitCameraToObjects(source, ids, options)
                : camera.suggestCameraDistance(source, ids, options)
            break
          }
          case 'suggestCameraTransform': {
            const fields = knownFields(
              input,
              ['camera', 'objectIds', ...suggestTransformFields],
              operation,
            )
            const source = resolveCamera(
              fields.camera,
              (id, sampleTime) => host.camera?.(id, sampleTime),
              time,
            )
            const ids = stringList(fields.objectIds, 'objectIds', 4096)
            const fit = parseCameraFitOptions(fields)
            const pixel = fit.rendererRequested ? host.renderer?.() : undefined
            if (fit.rendererRequested && !pixel)
              throw new SpatialError(
                'CAPABILITY_UNAVAILABLE',
                '当前宿主未提供 WebGL 渲染器',
              )
            raw = camera.suggestCameraTransform(source, ids, {
              ...fit.options,
              renderer: pixel,
            })
            break
          }
          case 'evaluateCameraCandidates': {
            const fields = knownFields(
              input,
              [
                'cameraIds',
                'cameras',
                'objectIds',
                'safeMargin',
                'frameFill',
                'cameraRadius',
                'width',
                'height',
                'renderer',
              ],
              operation,
            )
            if (
              (fields.cameraIds === undefined) ===
              (fields.cameras === undefined)
            )
              throw new SpatialError(
                'INVALID_INPUT',
                'cameraIds 与 cameras 必须提供一个',
              )
            let cameras: SpatialCamera[]
            if (fields.cameraIds !== undefined) {
              cameras = stringList(fields.cameraIds, 'cameraIds', 128).map(
                (id) => {
                  const value = host.camera?.(id, time)
                  if (!value)
                    throw new SpatialError(
                      'CAPABILITY_UNAVAILABLE',
                      `无法解析摄影机 ${id}`,
                    )
                  return value
                },
              )
            } else {
              if (!Array.isArray(fields.cameras) || fields.cameras.length > 128)
                throw new SpatialError('INVALID_INPUT', 'cameras 数量无效')
              cameras = fields.cameras.map((value, index) =>
                resolveCamera(value, undefined, time),
              )
            }
            const fit = parseCameraFitOptions(fields)
            const pixel = fit.rendererRequested ? host.renderer?.() : undefined
            if (fit.rendererRequested && !pixel)
              throw new SpatialError(
                'CAPABILITY_UNAVAILABLE',
                '当前宿主未提供 WebGL 渲染器',
              )
            raw = camera.evaluateCameraCandidates(
              cameras,
              stringList(fields.objectIds, 'objectIds', 4096),
              {
                ...budget,
                ...fit.options,
                renderer: pixel,
              },
            )
            break
          }
          default:
            throw new SpatialError('INVALID_INPUT', '未知求解操作')
        }
        const proposal =
          operation.startsWith('fitCamera') ||
          operation.startsWith('suggestCamera') ||
          operation === 'evaluateCameraCandidates' ||
          operation === 'findGround'
            ? {status: 'ok'}
            : makeProposal(capture, operation, raw)
        return resultEnvelope(
          'spatial.solve',
          capture,
          operation,
          raw,
          proposal.status,
          proposal.proposal,
        )
      },
    )
  }

  async function apply(
    args: unknown,
    context: SpatialCommandContext = {},
  ): Promise<SpatialCommandResult> {
    const object = knownFields(
      args,
      ['proposal', 'expectedRevision', 'mode'],
      'spatial.apply',
    )
    const expectedRevision = integerNumber(
      object.expectedRevision,
      'spatial.apply.expectedRevision',
    )
    if (expectedRevision < 0)
      throw new SpatialError('INVALID_INPUT', 'expectedRevision 不得为负')
    const mode = object.mode ?? 'submit'
    if (mode !== 'preflight' && mode !== 'begin' && mode !== 'submit')
      throw new SpatialError('INVALID_INPUT', 'spatial.apply.mode 无效')
    const proposal = parseSpatialProposal(object.proposal)
    if (!proposal.changed || !proposal.transforms.length)
      throw new SpatialError('INVALID_INPUT', '空间提案未改变任何变换')
    if (!host.apply)
      throw new SpatialError(
        'CAPABILITY_UNAVAILABLE',
        '当前宿主未启用受控空间执行',
      )
    check(!context.signal?.aborted, 'ABORTED', '空间执行已取消')
    const outcome = await host.apply(
      proposal,
      {expectedRevision, mode},
      context,
    )
    if (
      outcome.capture.cursor.scene !== proposal.cursor.scene ||
      outcome.capture.cursor.incarnation !== proposal.cursor.incarnation
    )
      throw new SpatialError('STALE_SNAPSHOT', '空间执行返回的场景身份不一致')
    if (
      outcome.capture.cursor.revision !== expectedRevision &&
      outcome.capture.cursor.revision !== outcome.revision
    )
      throw new SpatialError('INVALID_STATE', '空间执行返回的版本与请求不一致')
    const resultObject =
      outcome.result &&
      typeof outcome.result === 'object' &&
      !Array.isArray(outcome.result)
        ? (outcome.result as Record<string, unknown>)
        : {value: outcome.result}
    return {
      schemaVersion: SPATIAL_SCHEMA_VERSION,
      apiVersion: SPATIAL_API_VERSION,
      command: 'spatial.apply',
      operation: 'apply',
      status: outcome.status,
      revision: outcome.revision ?? outcome.capture.cursor.revision,
      snapshot: snapshotSummary(outcome.capture),
      precision: collectPrecision(outcome.result),
      result: jsonValue({
        ...resultObject,
        ...(outcome.revision === undefined ? {} : {revision: outcome.revision}),
      }) as SpatialJsonValue,
    }
  }

  return {query, solve, apply}
}

export type SpatialCommandEngine = ReturnType<typeof createSpatialCommandEngine>
