import {maxSourceDepth, type SourceIssue} from '../../modeling/meshSources'
import type {EditableResult} from '../../modeling/editable'
import {
  generation,
  multiTopologyBatch,
  type TopologyTarget,
  topologyBatch,
  topologyNames,
  topologyOperations,
  topologyReportSchema,
  topologySchema,
  type TopologyOp,
  type TopologyReport,
} from './topology'
import {primitiveKinds} from '../../modeling/primitiveModel'
import {recipes, operationFromFields} from '../../modeling/recipes'
import {
  maxEffects,
  maxOpenings,
  maxDocumentUnits,
  modifierStack,
  type Solid,
  type Shape,
} from '../../modeling/document'
import {
  copyInput,
  editSteps,
  applyEdits,
  createSolid,
  inspectBase,
  maxBatch,
  ModelingEditError,
  supportedModifiers,
  type ModelingBase,
  type ModelingOp,
} from '../../modeling/edits'
import {
  bevelStart,
  faceRoles,
  modelingProtocol,
  patchStart,
  profileSideStart,
  type Packet,
} from '../../modeling/kernel'
import {AgentApiError} from '../errors'
import {formatSceneObjectId, parseSceneObjectId} from '../objectIds'
import type {AgentCommandRegistry} from '../registry'
import type {AgentRuntime} from '../runtime'
import type {JsonSchema, SceneObjectId, Vec3} from '../types'
import {
  optionalPlacementName,
  requireKnownFields,
  requireBoolean,
  requireString,
  requireVec3,
} from '../validation'
import {registerBakeAssetCommand, type BakeAssetArgs} from './bakeAsset'
import {assertIdleScene} from './context'

const operations = [
  'append',
  'setParam',
  'setEnabled',
  'move',
  'remove',
  'reselect',
] as const
const limits = {
  maxBatch,
  maxTargets: maxBatch,
  maxSourceDepth,
  maxDocumentUnits,
  maxEffects,
  maxOpenings,
  maxBevelSegments: 32,
  maxBridgeCuts: 32,
  maxBridgeTwist: 1024,
  maxGridSpan: 1023,
  maxGridOffset: 2048,
  maxProfilePoints: 4096,
  maxFacePage: 128,
  maxFaceAnchors: 16,
}

export type ModelingCapabilities = {
  version: number
  backend: string
  readOnlyReason?: string
  primitives: readonly string[]
  operations: readonly string[]
  topologyOperations: readonly string[]
  modifiers: readonly string[]
  presets: ReturnType<typeof operationFromFields>[]
  limits: typeof limits
}
export type ModelingReceipt = {
  objectId: SceneObjectId
  revision: number
  inputHash: string
}
export type ModelingStats = {
  vertices: number
  triangles: number
  edges: number
  faces: number
}
export type ModelingFace = {
  id: number
  owner: string
  role: string
  tags?: string[]
  triangles: number
  /** Complete local XYZ set for reselect and face operations when small enough. */
  anchors?: number[]
}
type Report = {warnings: string[]; stats: ModelingStats}
export type ModelingInspection = ModelingReceipt &
  Report & {
    placementId?: string
    sourceId?: string
    sources?: {
      depth: number
      units: number
      parts: {key: string; sourceId?: string}[]
      issue?: SourceIssue
    }
    topology?: Pick<EditableResult, 'mesh' | 'diagnostics'>
    analysis?: Record<string, unknown>
    base: ReturnType<typeof inspectBase>
    offset: number
    totalFaces: number
    faces: ModelingFace[]
    modifiers: {
      id: string
      kind: string
      enabled: boolean
      [key: string]: unknown
    }[]
  }
type Create = {
  name?: string
  position?: Vec3
  normal?: Vec3
  expectedRevision?: number
}
type Inspect = {
  topology?: boolean
  sectionHeight?: number
  compareTo?: SceneObjectId
  objectId: SceneObjectId
  offset?: number
  limit?: number
}
type Apply = {
  objectId: SceneObjectId
  expectedRevision: number
  expectedInputHash: string
} & (
  | {ops: ModelingOp[]; expectedGeneration?: never}
  | {ops: TopologyOp[]; expectedGeneration: number}
)
type ApplyMulti = {
  expectedRevision: number
  targets: (Omit<TopologyTarget, 'key'> & {objectId: SceneObjectId})[]
}
type MultiReceipt = {
  revision: number
  results: (Omit<ModelingReceipt, 'revision'> &
    Report &
    Required<
      Pick<TopologyReport, 'generation' | 'selection' | 'remap' | 'diagnostics'>
    >)[]
}
export type ModelingApi = {
  capabilities(): Promise<ModelingCapabilities>
  create(
    args: Create & {base: ModelingBase; recipe?: string},
  ): Promise<ModelingReceipt>
  inspect(args: Inspect): Promise<ModelingInspection>
  apply(args: Apply): Promise<ModelingReceipt & Report & TopologyReport>
  applyMulti(args: ApplyMulti): Promise<MultiReceipt>
  bakeAsset(args: BakeAssetArgs): Promise<{jobId: string}>
}

const text: JsonSchema = {type: 'string', minLength: 1}
const number: JsonSchema = {type: 'number'}
const revision: JsonSchema = {type: 'integer', minimum: 1}
const strings: JsonSchema = {type: 'array', items: text}
function object(
  properties: Record<string, JsonSchema>,
  required = Object.keys(properties),
): JsonSchema {
  return {type: 'object', properties, required, additionalProperties: false}
}
const baseSchema: JsonSchema = {
  oneOf: [
    object({kind: {enum: ['mesh']}}),
    object(
      {
        kind: {enum: ['primitive']},
        primitive: {enum: primitiveKinds},
        size: {type: 'number', description: '直径或文字厚度，米'},
        height: number,
        segments: {
          type: 'integer',
          minimum: 0,
          maximum: 128,
          description:
            'icosphere 为 0–4，thread 为 1–128，其余为 3–128，text3d 不支持',
        },
        text: {...text, description: '仅 text3d'},
      },
      ['kind', 'primitive', 'size', 'height'],
    ),
    object({
      kind: {enum: ['box']},
      id: {enum: ['box']},
      size: {type: 'array', items: number, minItems: 3, maxItems: 3},
      anchor: {enum: ['bottomCenter']},
    }),
    object({
      kind: {enum: ['profileExtrusion']},
      id: {enum: ['profile']},
      points: {
        type: 'array',
        items: object({id: text, x: number, z: number}),
        minItems: 3,
        maxItems: limits.maxProfilePoints,
      },
      height: number,
      plane: {enum: ['XZ']},
    }),
  ],
}
const xyz = {x: number, y: number, z: number}
const createProps = {
  name: {...text, maxLength: 120},
  position: object(xyz),
  normal: {
    ...object(xyz),
    description: '工作平面法线，局部 +Y 沿此方向，需要同时指定 position',
  },
  base: baseSchema,
  recipe: {
    ...text,
    maxLength: 8192,
    description: '可选的初始几何 Pipe 脚本，与基体一同求值并提交',
  },
  expectedRevision: revision,
}
const inspectProps = {
  topology: {
    type: 'boolean',
    description: '校验并返回可编辑控制网格和持久元素 ID',
  },
  sectionHeight: number,
  compareTo: text,
  objectId: text,
  offset: {type: 'integer', minimum: 0},
  limit: {type: 'integer', minimum: 1, maximum: limits.maxFacePage},
}
const applyProps = {
  expectedGeneration: {
    ...generation,
    description:
      '拓扑批处理必填，取自 inspect({topology:true}) 的 topology.mesh.generation',
  },
  objectId: text,
  expectedRevision: revision,
  expectedInputHash: text,
  ops: {
    type: 'array',
    minItems: 1,
    maxItems: maxBatch,
    items: {
      oneOf: [
        ...topologyOperations,
        object({
          op: {enum: ['append']},
          modifier: {
            type: 'object',
            required: ['kind', 'id'],
            properties: {kind: {enum: supportedModifiers}, id: text},
          },
        }),
        object({
          op: {enum: ['setParam']},
          id: text,
          field: text,
          value: {oneOf: [number, text, {type: 'boolean'}, {type: 'array'}]},
        }),
        object({
          op: {enum: ['setEnabled']},
          id: text,
          enabled: {type: 'boolean'},
        }),
        object({op: {enum: ['move']}, id: text, direction: {enum: [-1, 1]}}),
        object({op: {enum: ['remove']}, id: text}),
        object(
          {
            op: {enum: ['reselect']},
            id: text,
            anchors: {type: 'array', items: number},
            refs: strings,
            parts: {type: 'array', items: number},
            firstSize: number,
          },
          ['op', 'id', 'anchors'],
        ),
      ],
    },
  },
}
function batchKind(names: readonly string[], maxItems = maxBatch): JsonSchema {
  return {
    properties: {ops: {maxItems, items: {properties: {op: {enum: names}}}}},
  }
}
const targetProps = {
  objectId: text,
  expectedInputHash: text,
  expectedGeneration: generation,
  ops: {
    type: 'array',
    minItems: 1,
    maxItems: maxBatch,
    items: {
      oneOf: topologyOperations.filter(
        (s) =>
          !['join', 'separate'].includes(String(s.properties!.op.enum![0])),
      ),
    },
  },
}
const multiProps = {
  expectedRevision: revision,
  targets: {
    type: 'array',
    minItems: 2,
    maxItems: limits.maxTargets,
    items: {
      ...object(targetProps),
      oneOf: [
        batchKind(
          topologyNames.filter(
            (op) => op !== 'join' && op !== 'separate' && op !== 'polyline',
          ),
        ),
        batchKind(['polyline'], 1),
      ],
    },
  },
}
const receipt = {objectId: text, inputHash: text, revision}
const report = {
  warnings: strings,
  stats: object({
    vertices: number,
    triangles: number,
    edges: number,
    faces: number,
  }),
}
const errors = [
  'API_DISPOSED',
  'INVALID_ARGUMENT',
  'INVALID_ID_KIND',
  'OBJECT_NOT_FOUND',
  'INVALID_STATE',
  'SCENE_UNAVAILABLE',
  'CAPABILITY_UNAVAILABLE',
  'FORBIDDEN',
  'REVISION_CONFLICT',
  'RESOURCE_LOAD_FAILED',
]

function integer(
  value: unknown,
  field: string,
  min: number,
  max = Number.MAX_SAFE_INTEGER,
) {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < min ||
    value > max
  )
    throw new AgentApiError('INVALID_ARGUMENT', field + ' 超出整数范围', {
      details: {field, min, max},
    })
  return value
}
function modelKey(args: Record<string, unknown>) {
  const {kind, key} = parseSceneObjectId(requireString(args, 'objectId'))
  if (kind !== 'model')
    throw new AgentApiError('INVALID_ID_KIND', '建模命令需要 model 对象')
  return key
}
function validateEdit<T>(fn: () => T, currentHash?: string): T {
  try {
    return fn()
  } catch (error) {
    if (!(error instanceof ModelingEditError)) throw error
    throw new AgentApiError('INVALID_ARGUMENT', error.message, {
      details: {
        ...error.details,
        currentHash,
        suggestion: '检查基体、修改器 ID、参数范围和操作顺序。',
      },
    })
  }
}
// Evaluate the initial modifier with the base before placing anything in the
// scene. Invalid geometry must not leave an empty placeholder in the project.
export function initialSolid(base: unknown, recipe?: unknown) {
  return validateEdit(() => {
    const solid = createSolid(base)
    if (solid.shape.editable && recipe !== undefined)
      throw new ModelingEditError({
        field: 'recipe',
        reason:
          'Geometry Pipe requires a solid base. Use a box base with a mesh() constructor.',
      })
    return recipe === undefined
      ? solid
      : applyEdits(solid, [
          {
            op: 'append',
            modifier: {kind: 'recipe', id: 'op1', enabled: true, code: recipe},
          },
        ])
  })
}
function countFaces(mesh: Packet) {
  const counts = new Map<number, number>()
  for (const role of mesh.triangleToFace)
    counts.set(role, (counts.get(role) ?? 0) + 1)
  return counts
}
function facePage(
  shape: Shape,
  mesh: Packet,
  counts: Map<number, number>,
  offset: number,
  limit: number,
): ModelingFace[] {
  const openings =
    shape.kind === 'box' ? shape.openings?.filter((c) => c.enabled) : undefined
  const page = [...counts]
    .sort(([a], [b]) => a - b)
    .slice(offset, offset + limit)
  // A partial vertex set could select the wrong patch. Omit oversized faces'
  // anchors completely, and only collect points for the requested page.
  const vertices = new Map(
    page.map(([id]) => [id, new Map<string, number[]>()]),
  )
  mesh.triangleToFace.forEach((id, i) => {
    const points = vertices.get(id)
    if (!points) return
    for (let j = 0; j < 3; j++) {
      const k = mesh.indices[i * 3 + j] * 3
      const point = [
        mesh.positions[k],
        mesh.positions[k + 1],
        mesh.positions[k + 2],
      ]
      points.set(point.join(), point)
      if (points.size > limits.maxFaceAnchors) {
        vertices.delete(id)
        break
      }
    }
  })
  return page.map(([id, triangles]) => {
    let owner: string = shape.kind
    let role: string
    if (mesh.editable) {
      role = 'face-' + id
    } else if (id >= patchStart) {
      owner = 'result'
      role = 'patch-' + (id - patchStart)
    } else if (id >= bevelStart) {
      owner = 'bevel'
      role = 'bevel-' + (id - bevelStart)
    } else if (id >= profileSideStart) {
      role = 'edge-' + (id - profileSideStart)
    } else if (id >= 6) {
      owner = openings?.[Math.floor((id - 6) / 4)]?.id ?? owner
      role = faceRoles[6 + ((id - 6) % 4)]
    } else role = faceRoles[id]
    const points = vertices.get(id)
    return {
      id,
      owner,
      role,
      triangles,
      ...(mesh.tags?.[id] ? {tags: [...mesh.tags[id]]} : {}),
      ...(points ? {anchors: [...points.values()].flat()} : {}),
    }
  })
}
// Keep the bridge independent of mesh size. In particular a Boolean stores
// its source triangles in the document, but those are never public edits.
function modifiers(shape: Shape): ModelingInspection['modifiers'] {
  return modifierStack(shape).map((m) => {
    const item: ModelingInspection['modifiers'][number] = {
      ...m,
      enabled: m.enabled !== false,
    }
    if (m.kind === 'boolean') {
      item.triangleCount = m.triangles.length / 9
      delete item.triangles
    }
    if (m.kind === 'recipe' && m.asset) item.asset = {format: m.asset.format}
    return structuredClone(item)
  })
}

type Current = ReturnType<
  NonNullable<AgentRuntime['handlers']['modeling']>['get']
>
function reportFor(
  {controller, mesh}: Current,
  counts = countFaces(mesh),
): Report {
  const {invalid, failedStep, missingTool, linkError} = controller.read()
  const warnings: string[] = []
  if (invalid) warnings.push(failedStep ? 'invalid:' + failedStep : 'invalid')
  if (missingTool) warnings.push('missingTool')
  if (linkError) warnings.push('linkError')
  return {
    warnings,
    stats: {
      vertices:
        mesh.editable?.mesh.vertices.length ?? mesh.positions.length / 3,
      triangles: mesh.indices.length / 3,
      edges: mesh.edgeEndpoints.length / 2,
      faces: counts.size,
    },
  }
}

export function registerModelingCommands(
  registry: AgentCommandRegistry,
  runtime: AgentRuntime,
) {
  function service() {
    runtime.assertCurrent()
    const modeling = runtime.handlers.modeling
    if (!modeling)
      throw new AgentApiError('SCENE_UNAVAILABLE', '场景未绑定建模服务')
    return modeling
  }
  function guard(expectedRevision?: number) {
    return () => {
      runtime.assertCurrent()
      if (expectedRevision !== undefined)
        runtime.assertRevision(expectedRevision)
    }
  }
  registry.register<void, ModelingCapabilities>({
    name: 'modeling.capabilities',
    kind: 'query',
    stateDomain: 'session',
    undoable: 'none',
    inputSchema: object({}),
    outputSchema: object(
      {
        version: number,
        backend: text,
        readOnlyReason: text,
        primitives: strings,
        operations: strings,
        topologyOperations: strings,
        modifiers: strings,
        presets: {type: 'array', items: {type: 'object'}},
        limits: {type: 'object'},
      },
      [
        'version',
        'backend',
        'primitives',
        'operations',
        'topologyOperations',
        'modifiers',
        'presets',
        'limits',
      ],
    ),
    errorCodes: ['API_DISPOSED', 'INVALID_ARGUMENT'],
    validate(value) {
      if (value !== undefined) requireKnownFields(value, {})
    },
    async execute() {
      runtime.assertCurrent()
      const available = runtime.handlers.modeling?.capabilities() ?? {
        backend: 'unavailable',
        readOnlyReason: 'SCENE_UNAVAILABLE',
      }
      return {
        ...available,
        version: modelingProtocol,
        primitives: [...primitiveKinds],
        operations: [...operations],
        topologyOperations: [...topologyNames],
        modifiers: [...supportedModifiers],
        presets: recipes.map((r, i) => operationFromFields(i, r.fields)),
        limits: {...limits},
      }
    },
  })
  registry.register<Create & {solid: Solid}, ModelingReceipt>({
    name: 'modeling.create',
    kind: 'mutation',
    stateDomain: 'project',
    undoable: 'single-step',
    completion: 'mounted',
    inputSchema: object(createProps, ['base']),
    outputSchema: object(receipt),
    errorCodes: errors,
    validate(value) {
      const args = requireKnownFields(value, createProps)
      const normal =
        args.normal === undefined
          ? undefined
          : requireVec3(requireKnownFields(args.normal, xyz), 'normal')
      if (normal) {
        const length = normal.x ** 2 + normal.y ** 2 + normal.z ** 2
        if (
          args.position === undefined ||
          !Number.isFinite(length) ||
          length < 1e-12
        )
          throw new AgentApiError(
            'INVALID_ARGUMENT',
            '工作平面需要位置和非零法线',
          )
      }
      return {
        normal,
        name: optionalPlacementName(args),
        position:
          args.position === undefined
            ? undefined
            : requireVec3(requireKnownFields(args.position, xyz)),
        expectedRevision:
          args.expectedRevision === undefined
            ? undefined
            : integer(args.expectedRevision, 'expectedRevision', 1),
        solid: initialSolid(args.base, args.recipe),
      }
    },
    async execute({expectedRevision, ...args}) {
      const api = service()
      const check = guard(expectedRevision)
      check()
      const key = await api.create({...args, guard: check})
      const revision = await runtime.nextRevision()
      return {
        objectId: formatSceneObjectId('model', key),
        revision,
        inputHash: api.get(key).inputHash,
      }
    },
  })
  registry.register<
    {
      key: string
      offset: number
      limit: number
      height?: number
      peer?: string
      topology?: boolean
    },
    ModelingInspection
  >({
    name: 'modeling.inspect',
    kind: 'query',
    stateDomain: 'project',
    undoable: 'none',
    inputSchema: object(inspectProps, ['objectId']),
    outputSchema: object(
      {
        ...receipt,
        ...report,
        analysis: {type: 'object'},
        topology: topologySchema,
        placementId: text,
        sourceId: text,
        sources: object(
          {
            depth: number,
            units: number,
            parts: {
              type: 'array',
              items: object({key: text, sourceId: text}, ['key']),
            },
            issue: text,
          },
          ['depth', 'units', 'parts'],
        ),
        base: {
          oneOf: [
            baseSchema,
            object({
              kind: {enum: ['mesh']},
              id: {enum: ['mesh']},
              triangles: number,
            }),
          ],
        },
        modifiers: {type: 'array', items: {type: 'object'}},
        faces: {
          type: 'array',
          items: object(
            {
              id: number,
              owner: text,
              role: text,
              tags: strings,
              triangles: number,
              anchors: {
                type: 'array',
                items: number,
                maxItems: limits.maxFaceAnchors * 3,
              },
            },
            ['id', 'owner', 'role', 'triangles'],
          ),
        },
        offset: number,
        totalFaces: number,
      },
      [
        ...Object.keys(receipt),
        ...Object.keys(report),
        'base',
        'modifiers',
        'faces',
        'offset',
        'totalFaces',
      ],
    ),
    errorCodes: errors,
    validate(value) {
      const args = requireKnownFields(value, inspectProps)
      const height = args.sectionHeight
      if (
        height !== undefined &&
        (typeof height !== 'number' || !Number.isFinite(height))
      )
        throw new AgentApiError(
          'INVALID_ARGUMENT',
          'Expected a finite section height',
        )
      const peer =
        args.compareTo === undefined
          ? undefined
          : modelKey({objectId: args.compareTo})
      if (peer === modelKey(args))
        throw new AgentApiError(
          'INVALID_ARGUMENT',
          'Choose a different comparison solid',
        )
      return {
        height,
        peer,
        topology:
          args.topology === undefined
            ? false
            : requireBoolean(args, 'topology'),
        key: modelKey(args),
        offset:
          args.offset === undefined ? 0 : integer(args.offset, 'offset', 0),
        limit:
          args.limit === undefined
            ? 64
            : integer(args.limit, 'limit', 1, limits.maxFacePage),
      }
    },
    async execute({key, offset, limit, height, peer, topology}, {signal}) {
      const api = service()
      if (peer) await api.ensure(peer, signal)
      await api.ensure(key, signal)
      const analysis =
        height !== undefined || peer
          ? await api.analyze(key, height ?? 0, peer)
          : undefined
      const inspected = topology
        ? await api.inspectTopology(key, signal)
        : undefined
      signal?.throwIfAborted()
      runtime.assertCurrent()
      const current = api.get(key)
      const solid = current.controller.read()
      const counts = countFaces(current.mesh)
      return {
        objectId: formatSceneObjectId('model', key),
        revision: runtime.revision,
        inputHash: current.inputHash,
        ...(analysis ? {analysis} : {}),
        ...(inspected ? {topology: inspected} : {}),
        ...api.inspectSources(current),
        base: inspectBase(solid),
        modifiers: modifiers(solid.shape),
        faces: facePage(solid.shape, current.mesh, counts, offset, limit),
        offset,
        totalFaces: counts.size,
        ...reportFor(current, counts),
      }
    },
  })
  registry.register<
    {
      key: string
      expectedRevision: number
      expectedInputHash: string
      ops: unknown
      expectedGeneration?: number
    },
    ModelingReceipt & Report & TopologyReport
  >({
    name: 'modeling.apply',
    kind: 'mutation',
    stateDomain: 'project',
    undoable: 'single-step',
    completion: 'committed',
    inputSchema: {
      ...object(applyProps, [
        'objectId',
        'expectedRevision',
        'expectedInputHash',
        'ops',
      ]),
      oneOf: [
        {...batchKind(operations), not: {required: ['expectedGeneration']}},
        {
          ...batchKind(
            topologyNames.filter(
              (op) => op !== 'join' && op !== 'separate' && op !== 'polyline',
            ),
          ),
          required: ['expectedGeneration'],
        },
        {...batchKind(['join'], 1), required: ['expectedGeneration']},
        {...batchKind(['separate'], 1), required: ['expectedGeneration']},
        {...batchKind(['polyline'], 1), required: ['expectedGeneration']},
      ],
    },
    outputSchema: object({...receipt, ...report, ...topologyReportSchema}, [
      ...Object.keys(receipt),
      ...Object.keys(report),
    ]),
    errorCodes: errors,
    validate(value) {
      const args = requireKnownFields(value, applyProps)
      return {
        key: modelKey(args),
        expectedRevision: integer(args.expectedRevision, 'expectedRevision', 1),
        expectedInputHash: requireString(args, 'expectedInputHash'),
        expectedGeneration:
          args.expectedGeneration === undefined
            ? undefined
            : integer(args.expectedGeneration, 'expectedGeneration', 0),
        ops: args.ops,
      }
    },
    async execute(
      {key, expectedRevision, expectedInputHash, expectedGeneration, ops},
      {signal},
    ) {
      const api = service()
      const check = guard(expectedRevision)
      check()
      const current = api.get(key)
      if (current.inputHash !== expectedInputHash)
        throw new AgentApiError('REVISION_CONFLICT', '建模输入已变化', {
          details: {
            currentHash: current.inputHash,
            reason: 'INPUT_HASH_MISMATCH',
            field: 'expectedInputHash',
            suggestion: '重新调用 modeling.inspect 后重试。',
          },
        })
      if (expectedGeneration !== undefined) {
        const batch = validateEdit(() => topologyBatch(ops), current.inputHash)
        const topology = await api.applyTopology({
          key,
          expectedInputHash,
          expectedGeneration,
          ops: batch,
          guard: check,
          signal,
        })
        const revision = await runtime.nextRevision()
        const result = api.get(key)
        return {
          objectId: formatSceneObjectId('model', key),
          revision,
          inputHash: result.inputHash,
          ...reportFor(result),
          ...topology,
        }
      }
      const edits = editSteps(current.controller.read(), ops, (objectId) =>
        api.constraint(key, modelKey({objectId})),
      )
      const advance = (frame?: Packet) =>
        validateEdit(() => edits.next(frame), current.inputHash)
      let step = advance()
      while (!step.done) {
        const frame = await api.referenceFrame(key, step.value)
        check()
        step = advance(frame)
      }
      const solid = step.value
      await api.apply({key, solid, expectedInputHash, guard: check})
      const revision = await runtime.nextRevision()
      const result = api.get(key)
      return {
        objectId: formatSceneObjectId('model', key),
        revision,
        inputHash: result.inputHash,
        ...reportFor(result),
      }
    },
  })
  registry.register<
    {expectedRevision: number; targets: TopologyTarget[]},
    MultiReceipt
  >({
    name: 'modeling.applyMulti',
    kind: 'mutation',
    stateDomain: 'project',
    undoable: 'single-step',
    completion: 'committed',
    inputSchema: object(multiProps),
    outputSchema: object({
      revision,
      results: {
        type: 'array',
        minItems: 2,
        maxItems: limits.maxTargets,
        items: object({
          objectId: text,
          inputHash: text,
          ...report,
          generation,
          selection: topologyReportSchema.selection,
          remap: topologyReportSchema.remap,
          diagnostics: topologyReportSchema.diagnostics,
        }),
      },
    }),
    errorCodes: errors,
    validate(value) {
      const args = requireKnownFields(
        validateEdit(() => copyInput(value)),
        multiProps,
      )
      const expectedRevision = integer(
        args.expectedRevision,
        'expectedRevision',
        1,
      )
      if (
        !Array.isArray(args.targets) ||
        args.targets.length < 2 ||
        args.targets.length > limits.maxTargets
      )
        throw new AgentApiError(
          'INVALID_ARGUMENT',
          'Expected 2 to ' + limits.maxTargets + ' mesh targets',
        )
      const seen = new Set<string>()
      const targets = args.targets.map((entry, targetIndex) => {
        try {
          const target = requireKnownFields(entry, targetProps)
          const key = modelKey(target)
          if (seen.has(key))
            throw new AgentApiError('INVALID_ARGUMENT', 'Duplicate mesh target')
          seen.add(key)
          return {
            key,
            expectedGeneration: integer(
              target.expectedGeneration,
              'expectedGeneration',
              0,
            ),
            expectedInputHash: requireString(target, 'expectedInputHash'),
            ops: multiTopologyBatch(target.ops),
          }
        } catch (error) {
          if (error instanceof AgentApiError)
            throw new AgentApiError(error.code, error.message, {
              details: {...(error.details as object), targetIndex},
            })
          throw error
        }
      })
      return {expectedRevision, targets}
    },
    async execute({expectedRevision, targets}, {signal}) {
      const api = service()
      const check = guard(expectedRevision)
      check()
      const reports = await api.applyTopologyMulti(
        targets,
        () => {
          check()
          assertIdleScene()
        },
        signal,
      )
      const revision = await runtime.nextRevision()
      return {
        revision,
        results: targets.map(({key}, i) => {
          const current = api.get(key)
          return {
            objectId: formatSceneObjectId('model', key),
            inputHash: current.inputHash,
            ...reportFor(current),
            ...reports[i],
          }
        }),
      }
    },
  })
  registerBakeAssetCommand(registry, runtime)
}
