/**
 * paths / paths.session 命令(2026-10-17,Task 11):listPresets /
 * createPreset / addPoint / updatePoint / deletePoint / setPointTiming /
 * sample + startEditing / exitEditing / selectPoint。
 *
 * 执行顺序(写命令):assertActive → 参数/类型/存在性校验(点级校验在
 * pathCommands 领域函数内) → beforeWrite 里做 expectedRevision 乐观并发
 * (先于任何副作用,同 cameras 排序) → 单个事务写完(一个命令一个
 * 撤销步骤)。删除最后一点 = 整路径删除,走 deletePathDomain(含相机
 * 回退与注册表清理,Task 14 共用)。
 *
 * sample 是查询:只认注册表清单(privateAPI 探测,不创建)与
 * pathRuntime 里 CameraPath 登记的采样器(与当前渲染同一曲线实现);
 * 路径未挂载返回 INVALID_STATE,绝不调会创建 meta 的读取函数
 * (getPathMeta/readPathPoints)。
 *
 * 会话命令(session 域,undoable:none)经 Scene Runtime handler
 * (生产由 WorkbenchViewport 绑定,Task 15 接线):exitPathEditing 清编辑态,
 * 点选择经 selection.clear 同款的 clearPathPointSelection 一并清理。
 */
import {AgentApiError} from '../errors'
import type {AgentCommandRegistry} from '../registry'
import type {AgentRuntime} from '../runtime'
import {Vector3} from 'three'
import {formatSceneObjectId} from '../objectIds'
import {resolveRegisteredPathKey} from '../objectResolver'
import type {JsonSchema, SceneObjectId, Vec3} from '../types'
import {
  requireBoolean,
  requireFiniteNumber,
  requireKnownFields,
  requireObject,
  requireString,
  requireVec3,
} from '../validation'
import {pathExists, readPathPoints, readPathTransform} from '../../CameraPath'
import {getSceneSheetObject} from '../runtime/objectRuntime'
import {
  buildWorldPathCurve,
  effectiveUs,
  isPathClosed,
  isPathPointTimingEditable,
  parsePathPoints,
  pathHandles,
  pathHandleType,
} from '../../pathModel'
import {PATH_PRESETS} from '../../pathPresets'
import type {PathPointEntry} from '../../pathModel'
import {
  addPathPointDomain,
  createPath,
  createPresetPath,
  defaultPresetSpot,
  deletePathPointDomain,
  insertPathPointDomain,
  setPathClosedDomain,
  setPathPointTimingDomain,
  updatePathPointDomain,
} from '../pathCommands'
import {getPathSampler} from '../runtime/pathRuntime'

declare module '../runtime' {
  interface AgentSceneRuntimeHandlers {
    /**
     * 进入路径编辑模式(WorkbenchViewport 绑定,转发 enterPathEdit:置编辑态
     * 并清掉 theatre 对象选中,两套 gizmo 不同时出现);pathKey 的存在性
     * 由命令侧先校验。
     */
    startPathEditing(args: {pathKey: string}): void
    /**
     * 退出路径编辑模式(WorkbenchViewport 绑定,失焦式退出:清编辑态,
     * 不回头重选路径本体)。
     */
    exitPathEditing(): void
    /**
     * 选中路径控制点(WorkbenchViewport 绑定);路径正在编辑与点存在性
     * 由命令侧先校验。
     */
    selectPathPoint(args: {pathKey: string; pointKey: string}): void
    /**
     * 当前路径编辑会话状态(selectPoint 的"路径正在编辑"校验用);
     * 未编辑时 pathKey 为 null。
     */
    getPathEditingState(): {pathKey: string | null; pointKey: string | null}
  }
}

/** 预设条目 DTO(listPresets 输出;与 PathPreset 同形状的可序列化子集) */
export type PathPresetInfo = {
  id: string
  name: string
  en: string
  closed: boolean
  durSeconds: number
}

/** 路径门面(Task 15 由同名命令转发实现) */
export type PathsApi = {
  get(args: {pathId: SceneObjectId}): Promise<PathState>
  listPresets(): Promise<PathPresetInfo[]>
  create(args: CreatePathArgs): Promise<CreatedPath>
  createPreset(args: {
    preset: string
    at?: Vec3
    expectedRevision?: number
  }): Promise<CreatedPath>
  addPoint(args: {
    pathId: SceneObjectId
    position?: Vec3
    expectedRevision?: number
  }): Promise<CreatedPoint>
  insertPoint(args: {
    pathId: SceneObjectId
    pointKey: string
    expectedRevision?: number
  }): Promise<CreatedPoint>
  updatePoint(args: {
    pathId: SceneObjectId
    pointKey: string
    position?: Vec3
    handles?: {side: 'left' | 'right'; offset: Vec3}
    handleType?: HandleType
    tilt?: number
    expectedRevision?: number
  }): Promise<{revision: number}>
  setClosed(args: {
    pathId: SceneObjectId
    closed: boolean
    expectedRevision?: number
  }): Promise<{revision: number}>
  deletePoint(args: {
    pathId: SceneObjectId
    pointKey: string
    expectedRevision?: number
  }): Promise<{revision: number; pathDeleted: boolean}>
  setPointTiming(args: {
    pathId: SceneObjectId
    pointKey: string
    u: number | null
    expectedRevision?: number
  }): Promise<{revision: number}>
  sample(args: {pathId: SceneObjectId; u: number}): Promise<{position: Vec3}>
}

/** 路径编辑会话门面(Task 15 由同名命令转发实现) */
export type PathsSessionApi = {
  startEditing(args: {pathId: SceneObjectId}): Promise<void>
  exitEditing(): Promise<void>
  selectPoint(args: {pathId: SceneObjectId; pointKey: string}): Promise<void>
}

type CreatePathArgs = {
  at?: Vec3
  points?: Vec3[]
  closed?: boolean
  expectedRevision?: number
}
type CreatedPath = {
  pathId: SceneObjectId
  pointKeys: string[]
  revision: number
}
type CreatedPoint = {pointKey: string; revision: number}
type CreatePresetArgs = {
  preset: string
  at?: Vec3
  expectedRevision?: number
}
type PathRefArgs = {pathId: string; expectedRevision?: number}
type AddPointArgs = PathRefArgs & {position?: Vec3}
type PointRefArgs = PathRefArgs & {pointKey: string}
type SetClosedArgs = PathRefArgs & {closed: boolean}
type HandleType = NonNullable<PathPointEntry['handleType']>
const handleTypes: readonly HandleType[] = ['auto', 'aligned', 'free', 'vector']
type UpdatePointArgs = {
  pathId: string
  pointKey: string
  position?: Vec3
  handles?: {side: 'left' | 'right'; offset: Vec3}
  handleType?: HandleType
  tilt?: number
  expectedRevision?: number
}
type SetPointTimingArgs = {
  pathId: string
  pointKey: string
  u: number | null
  expectedRevision?: number
}
type PathState = {
  pathId: SceneObjectId
  revision: number
  closed: boolean
  progress: number
  transform: {position: Vec3; rotation: Vec3; scale: Vec3}
  points: Array<{
    pointKey: string
    position: Vec3
    handleType: HandleType
    handles: {left: Vec3; right: Vec3}
    tilt: number
    u: number
    timing: 'fixed' | 'auto' | 'explicit'
  }>
}
type SampleArgs = {pathId: string; u: number}

const vec3Schema: JsonSchema = {
  type: 'object',
  properties: {
    x: {type: 'number'},
    y: {type: 'number'},
    z: {type: 'number'},
  },
  required: ['x', 'y', 'z'],
  additionalProperties: false,
}

const pathIdProperty: JsonSchema = {
  type: 'string',
  description: '带类型路径 ID,path:<key>',
}

const expectedRevisionProperty: JsonSchema = {
  type: 'number',
  description: '乐观并发:读取场景时的 revision',
}

const pointKeyProperty: JsonSchema = {
  type: 'string',
  description: '控制点标识，如 P2',
}
const closedProperty: JsonSchema = {
  type: 'boolean',
  description: '连接末点和首点',
}
const createPathProperties: Record<string, JsonSchema> = {
  at: {...vec3Schema, description: '路径原点的世界坐标，省略时自动避让'},
  points: {
    type: 'array',
    items: vec3Schema,
    description: '局部坐标的控制点，省略时创建空路径',
  },
  closed: closedProperty,
  expectedRevision: expectedRevisionProperty,
}
const createdPathOutput: JsonSchema = {
  type: 'object',
  properties: {
    pathId: pathIdProperty,
    pointKeys: {type: 'array', items: {type: 'string'}},
    revision: {type: 'number'},
  },
  required: ['pathId', 'pointKeys', 'revision'],
}
const createdPointOutput: JsonSchema = {
  type: 'object',
  properties: {pointKey: pointKeyProperty, revision: {type: 'number'}},
  required: ['pointKey', 'revision'],
}

function requirePointPositions(value: unknown): Vec3[] {
  if (!Array.isArray(value)) {
    throw new AgentApiError('INVALID_ARGUMENT', 'points 必须是控制点位置数组')
  }
  return Array.from(value, (point, i) => requireVec3(point, `points[${i}]`))
}

function requireHandleType(value: unknown): HandleType {
  const handleType = handleTypes.find((type) => type === value)
  if (handleType === undefined) {
    throw new AgentApiError(
      'INVALID_ARGUMENT',
      'handleType 必须是有效的手柄类型',
      {
        details: {handleType: value},
      },
    )
  }
  return handleType
}

const revisionOutput: JsonSchema = {
  type: 'object',
  properties: {revision: {type: 'number'}},
  required: ['revision'],
}

const voidOutput: JsonSchema = {type: 'object', additionalProperties: false}

function optionalExpectedRevision(value: unknown): number | undefined {
  return value === undefined
    ? undefined
    : requireFiniteNumber(value, 'expectedRevision')
}

/** 未绑定 Scene Runtime handler = SCENE_UNAVAILABLE(不静默成功) */
function requireHandler<K extends keyof AgentRuntime['handlers']>(
  runtime: AgentRuntime,
  key: K,
): NonNullable<AgentRuntime['handlers'][K]> {
  const handler = runtime.handlers[key]
  if (!handler) {
    throw new AgentApiError(
      'SCENE_UNAVAILABLE',
      `Scene Runtime 未绑定 ${String(key)},路径编辑会话不可用`,
    )
  }
  return handler
}

export function registerPathCommands(
  registry: AgentCommandRegistry,
  runtime: AgentRuntime,
): void {
  const revisionGuard = (expectedRevision: number | undefined) => () => {
    if (expectedRevision !== undefined) runtime.assertRevision(expectedRevision)
  }

  registry.register<Record<string, unknown>, PathPresetInfo[]>({
    name: 'paths.listPresets',
    kind: 'query',
    stateDomain: 'project',
    undoable: 'none',
    inputSchema: {type: 'object', additionalProperties: false},
    outputSchema: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: {type: 'string'},
          name: {type: 'string'},
          en: {type: 'string'},
          closed: {type: 'boolean'},
          durSeconds: {type: 'number'},
        },
        required: ['id', 'name', 'en', 'closed', 'durSeconds'],
      },
    },
    errorCodes: ['API_DISPOSED', 'INVALID_ARGUMENT'],
    validate: (value) =>
      value === undefined || value === null ? {} : requireObject(value),
    execute: async () => {
      runtime.assertActive()
      // 纯静态数据:不碰 sheet,零副作用
      return PATH_PRESETS.map(({id, name, en, closed, durSeconds}) => ({
        id,
        name,
        en,
        closed,
        durSeconds,
      }))
    },
  })

  registry.register<CreatePathArgs, CreatedPath>({
    name: 'paths.create',
    kind: 'mutation',
    stateDomain: 'project',
    undoable: 'single-step',
    completion: 'committed',
    inputSchema: {
      type: 'object',
      properties: createPathProperties,
      additionalProperties: false,
    },
    outputSchema: createdPathOutput,
    errorCodes: [
      'API_DISPOSED',
      'INVALID_ARGUMENT',
      'REVISION_CONFLICT',
      'SCENE_UNAVAILABLE',
    ],
    validate: (value) => {
      const args = requireKnownFields(value, createPathProperties)
      return {
        at: args.at === undefined ? undefined : requireVec3(args.at, 'at'),
        points:
          args.points === undefined
            ? undefined
            : requirePointPositions(args.points),
        closed:
          args.closed === undefined
            ? undefined
            : requireBoolean(args, 'closed'),
        expectedRevision: optionalExpectedRevision(args.expectedRevision),
      }
    },
    execute: async (args) => {
      runtime.assertActive()
      const {pathKey, pointKeys} = createPath(
        runtime.sheet,
        args.points ?? [],
        args.at ?? defaultPresetSpot(runtime.sheet),
        args.closed ?? false,
        revisionGuard(args.expectedRevision),
      )
      return {
        pathId: formatSceneObjectId('path', pathKey),
        pointKeys,
        revision: await runtime.nextRevision(),
      }
    },
  })

  registry.register<CreatePresetArgs, CreatedPath>({
    name: 'paths.createPreset',
    kind: 'mutation',
    stateDomain: 'project',
    undoable: 'single-step',
    completion: 'committed',
    inputSchema: {
      type: 'object',
      properties: {
        preset: {
          type: 'string',
          description: '预设 id(paths.listPresets 返回)',
        },
        at: {...vec3Schema, description: '显式落点(世界坐标);缺省自动避让'},
        expectedRevision: expectedRevisionProperty,
      },
      required: ['preset'],
      additionalProperties: false,
    },
    outputSchema: createdPathOutput,
    errorCodes: [
      'API_DISPOSED',
      'INVALID_ARGUMENT',
      'REVISION_CONFLICT',
      'SCENE_UNAVAILABLE',
    ],
    validate: (value) => {
      const args = requireObject(value)
      const preset = requireString(args, 'preset')
      let at: Vec3 | undefined
      if (args.at !== undefined) at = requireVec3(args.at, 'at')
      return {
        preset,
        at,
        expectedRevision: optionalExpectedRevision(args.expectedRevision),
      }
    },
    execute: async (args) => {
      runtime.assertActive()
      const preset = PATH_PRESETS.find((p) => p.id === args.preset)
      if (!preset) {
        throw new AgentApiError(
          'INVALID_ARGUMENT',
          `未知路径预设: ${args.preset}(可用:${PATH_PRESETS.map(
            (p) => p.id,
          ).join(', ')})`,
          {details: {preset: args.preset}},
        )
      }
      // 落点:显式 at 优先;缺省 findFreeSpot 避开已有放置/路径原点
      const center = args.at ?? defaultPresetSpot(runtime.sheet)
      const {pathKey, pointKeys} = createPresetPath(
        runtime.sheet,
        preset,
        center,
        revisionGuard(args.expectedRevision),
      )
      return {
        pathId: formatSceneObjectId('path', pathKey),
        pointKeys,
        revision: await runtime.nextRevision(),
      }
    },
  })

  registry.register<AddPointArgs, CreatedPoint>({
    name: 'paths.addPoint',
    kind: 'mutation',
    stateDomain: 'project',
    undoable: 'single-step',
    completion: 'committed',
    inputSchema: {
      type: 'object',
      properties: {
        pathId: pathIdProperty,
        position: {
          ...vec3Schema,
          description: '局部坐标，空路径需要指定首点位置',
        },
        expectedRevision: expectedRevisionProperty,
      },
      required: ['pathId'],
      additionalProperties: false,
    },
    outputSchema: createdPointOutput,
    errorCodes: [
      'API_DISPOSED',
      'INVALID_ARGUMENT',
      'INVALID_ID_KIND',
      'OBJECT_NOT_FOUND',
      'INVALID_STATE',
      'REVISION_CONFLICT',
      'SCENE_UNAVAILABLE',
    ],
    validate: (value) => {
      const args = requireObject(value)
      return {
        pathId: requireString(args, 'pathId'),
        position:
          args.position === undefined
            ? undefined
            : requireVec3(args.position, 'position'),
        expectedRevision: optionalExpectedRevision(args.expectedRevision),
      }
    },
    execute: async (args) => {
      runtime.assertActive()
      const key = resolveRegisteredPathKey(runtime.sheet, args.pathId)
      const {pointKey} = addPathPointDomain(
        runtime.sheet,
        key,
        args.position,
        revisionGuard(args.expectedRevision),
      )
      return {pointKey, revision: await runtime.nextRevision()}
    },
  })

  registry.register<PointRefArgs, CreatedPoint>({
    name: 'paths.insertPoint',
    kind: 'mutation',
    stateDomain: 'project',
    undoable: 'single-step',
    completion: 'committed',
    inputSchema: {
      type: 'object',
      properties: {
        pathId: pathIdProperty,
        pointKey: {
          ...pointKeyProperty,
          description: '待细分路径段的起始控制点',
        },
        expectedRevision: expectedRevisionProperty,
      },
      required: ['pathId', 'pointKey'],
      additionalProperties: false,
    },
    outputSchema: createdPointOutput,
    errorCodes: [
      'API_DISPOSED',
      'INVALID_ARGUMENT',
      'INVALID_ID_KIND',
      'OBJECT_NOT_FOUND',
      'PATH_POINT_NOT_FOUND',
      'INVALID_STATE',
      'REVISION_CONFLICT',
      'SCENE_UNAVAILABLE',
    ],
    validate: (value) => {
      const args = requireObject(value)
      return {
        pathId: requireString(args, 'pathId'),
        pointKey: requireString(args, 'pointKey'),
        expectedRevision: optionalExpectedRevision(args.expectedRevision),
      }
    },
    execute: async (args) => {
      runtime.assertActive()
      const key = resolveRegisteredPathKey(runtime.sheet, args.pathId)
      const {pointKey} = insertPathPointDomain(
        runtime.sheet,
        key,
        args.pointKey,
        revisionGuard(args.expectedRevision),
      )
      return {pointKey, revision: await runtime.nextRevision()}
    },
  })

  registry.register<SetClosedArgs, {revision: number}>({
    name: 'paths.setClosed',
    kind: 'mutation',
    stateDomain: 'project',
    undoable: 'single-step',
    completion: 'committed',
    inputSchema: {
      type: 'object',
      properties: {
        pathId: pathIdProperty,
        closed: closedProperty,
        expectedRevision: expectedRevisionProperty,
      },
      required: ['pathId', 'closed'],
      additionalProperties: false,
    },
    outputSchema: revisionOutput,
    errorCodes: [
      'API_DISPOSED',
      'INVALID_ARGUMENT',
      'INVALID_ID_KIND',
      'OBJECT_NOT_FOUND',
      'INVALID_STATE',
      'REVISION_CONFLICT',
      'SCENE_UNAVAILABLE',
    ],
    validate: (value) => {
      const args = requireObject(value)
      return {
        pathId: requireString(args, 'pathId'),
        closed: requireBoolean(args, 'closed'),
        expectedRevision: optionalExpectedRevision(args.expectedRevision),
      }
    },
    execute: async (args) => {
      runtime.assertActive()
      const key = resolveRegisteredPathKey(runtime.sheet, args.pathId)
      setPathClosedDomain(
        runtime.sheet,
        key,
        args.closed,
        revisionGuard(args.expectedRevision),
      )
      return {revision: await runtime.nextRevision()}
    },
  })

  registry.register<UpdatePointArgs, {revision: number}>({
    name: 'paths.updatePoint',
    kind: 'mutation',
    stateDomain: 'project',
    undoable: 'single-step',
    completion: 'committed',
    inputSchema: {
      type: 'object',
      properties: {
        pathId: pathIdProperty,
        pointKey: {type: 'string', description: '控制点 key,如 P2'},
        position: {
          ...vec3Schema,
          description: '新位置(相对路径原点的局部坐标)',
        },
        handles: {
          type: 'object',
          properties: {
            side: {type: 'string', enum: ['left', 'right']},
            offset: {
              ...vec3Schema,
              description: '被拖侧手柄相对控制点的新偏移',
            },
          },
          required: ['side', 'offset'],
          additionalProperties: false,
          description: '按当前手柄类型更新指定侧的偏移',
        },
        handleType: {type: 'string', enum: [...handleTypes]},
        tilt: {
          type: 'number',
          description: '控制点绕路径切线的倾斜角，单位为弧度',
        },
        expectedRevision: expectedRevisionProperty,
      },
      required: ['pathId', 'pointKey'],
      additionalProperties: false,
    },
    outputSchema: revisionOutput,
    errorCodes: [
      'API_DISPOSED',
      'INVALID_ARGUMENT',
      'INVALID_ID_KIND',
      'OBJECT_NOT_FOUND',
      'PATH_POINT_NOT_FOUND',
      'INVALID_STATE',
      'REVISION_CONFLICT',
      'SCENE_UNAVAILABLE',
    ],
    validate: (value) => {
      const args = requireObject(value)
      const pathId = requireString(args, 'pathId')
      const pointKey = requireString(args, 'pointKey')
      let position: Vec3 | undefined
      if (args.position !== undefined) {
        position = requireVec3(args.position, 'position')
      }
      let handles: {side: 'left' | 'right'; offset: Vec3} | undefined
      if (args.handles !== undefined) {
        const raw = requireObject(args.handles)
        const side = raw.side
        if (side !== 'left' && side !== 'right') {
          throw new AgentApiError(
            'INVALID_ARGUMENT',
            "handles.side 必须是 'left' 或 'right'",
            {details: {side}},
          )
        }
        handles = {side, offset: requireVec3(raw.offset, 'handles.offset')}
      }
      const handleType =
        args.handleType === undefined
          ? undefined
          : requireHandleType(args.handleType)
      const tilt =
        args.tilt === undefined
          ? undefined
          : requireFiniteNumber(args.tilt, 'tilt')
      if (handles && (handleType === 'auto' || handleType === 'vector')) {
        throw new AgentApiError(
          'INVALID_ARGUMENT',
          '自动手柄和矢量手柄由控制点位置计算，手动偏移需要对齐或自由手柄',
        )
      }
      if (
        !position &&
        !handles &&
        handleType === undefined &&
        tilt === undefined
      ) {
        throw new AgentApiError(
          'INVALID_ARGUMENT',
          'updatePoint 需要 position、handles、handleType 或 tilt 至少一项',
        )
      }
      return {
        pathId,
        pointKey,
        position,
        handles,
        handleType,
        tilt,
        expectedRevision: optionalExpectedRevision(args.expectedRevision),
      }
    },
    execute: async (args) => {
      runtime.assertActive()
      const key = resolveRegisteredPathKey(runtime.sheet, args.pathId)
      updatePathPointDomain(
        runtime.sheet,
        key,
        args.pointKey,
        {
          position: args.position,
          handle: args.handles,
          handleType: args.handleType,
          tilt: args.tilt,
        },
        revisionGuard(args.expectedRevision),
      )
      return {revision: await runtime.nextRevision()}
    },
  })

  registry.register<PointRefArgs, {revision: number; pathDeleted: boolean}>({
    name: 'paths.deletePoint',
    kind: 'mutation',
    stateDomain: 'project',
    undoable: 'single-step',
    completion: 'committed',
    inputSchema: {
      type: 'object',
      properties: {
        pathId: pathIdProperty,
        pointKey: {type: 'string', description: '控制点 key,如 P2'},
        expectedRevision: expectedRevisionProperty,
      },
      required: ['pathId', 'pointKey'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        revision: {type: 'number'},
        pathDeleted: {
          type: 'boolean',
          description: '删掉的是最后一点 → 整条路径已删除(含相机回退)',
        },
      },
      required: ['revision', 'pathDeleted'],
    },
    errorCodes: [
      'API_DISPOSED',
      'INVALID_ARGUMENT',
      'INVALID_ID_KIND',
      'OBJECT_NOT_FOUND',
      'PATH_POINT_NOT_FOUND',
      'INVALID_STATE',
      'REVISION_CONFLICT',
      'SCENE_UNAVAILABLE',
    ],
    validate: (value) => {
      const args = requireObject(value)
      return {
        pathId: requireString(args, 'pathId'),
        pointKey: requireString(args, 'pointKey'),
        expectedRevision: optionalExpectedRevision(args.expectedRevision),
      }
    },
    execute: async (args) => {
      runtime.assertActive()
      const key = resolveRegisteredPathKey(runtime.sheet, args.pathId)
      const {pathDeleted} = deletePathPointDomain(
        runtime.sheet,
        key,
        args.pointKey,
        revisionGuard(args.expectedRevision),
      )
      return {revision: await runtime.nextRevision(), pathDeleted}
    },
  })

  registry.register<SetPointTimingArgs, {revision: number}>({
    name: 'paths.setPointTiming',
    kind: 'mutation',
    stateDomain: 'project',
    undoable: 'single-step',
    completion: 'committed',
    inputSchema: {
      type: 'object',
      properties: {
        pathId: pathIdProperty,
        pointKey: {
          ...pointKeyProperty,
          description: '开放路径可调整内部点，闭合路径可调整首点以外的控制点',
        },
        u: {
          type: 'number',
          description:
            '全程进度锚点，限制在相邻锚点之间。传 null 恢复按世界弧长自动计算。',
        },
        expectedRevision: expectedRevisionProperty,
      },
      required: ['pathId', 'pointKey', 'u'],
      additionalProperties: false,
    },
    outputSchema: revisionOutput,
    errorCodes: [
      'API_DISPOSED',
      'INVALID_ARGUMENT',
      'INVALID_ID_KIND',
      'OBJECT_NOT_FOUND',
      'PATH_POINT_NOT_FOUND',
      'INVALID_STATE',
      'REVISION_CONFLICT',
      'SCENE_UNAVAILABLE',
    ],
    validate: (value) => {
      const args = requireObject(value)
      const pathId = requireString(args, 'pathId')
      const pointKey = requireString(args, 'pointKey')
      const rawU = args.u
      let u: number | null
      if (rawU === null) {
        u = null
      } else {
        u = requireFiniteNumber(rawU, 'u')
        if (u < 0 || u > 1) {
          throw new AgentApiError(
            'INVALID_ARGUMENT',
            `u 必须在 0~1 之间,收到: ${u}`,
            {details: {u}},
          )
        }
      }
      return {
        pathId,
        pointKey,
        u,
        expectedRevision: optionalExpectedRevision(args.expectedRevision),
      }
    },
    execute: async (args) => {
      runtime.assertActive()
      const key = resolveRegisteredPathKey(runtime.sheet, args.pathId)
      setPathPointTimingDomain(
        runtime.sheet,
        key,
        args.pointKey,
        args.u,
        revisionGuard(args.expectedRevision),
      )
      return {revision: await runtime.nextRevision()}
    },
  })

  registry.register<{pathId: string}, PathState>({
    name: 'paths.get',
    kind: 'query',
    stateDomain: 'project',
    undoable: 'none',
    inputSchema: {
      type: 'object',
      properties: {pathId: pathIdProperty},
      required: ['pathId'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        pathId: pathIdProperty,
        revision: {type: 'number'},
        closed: closedProperty,
        progress: {type: 'number', description: '当前共享进度，范围 0 到 1'},
        transform: {
          type: 'object',
          properties: {
            position: vec3Schema,
            rotation: vec3Schema,
            scale: vec3Schema,
          },
          required: ['position', 'rotation', 'scale'],
        },
        points: {
          type: 'array',
          description: '按曲线顺序排列的控制点',
          items: {
            type: 'object',
            properties: {
              pointKey: pointKeyProperty,
              position: {...vec3Schema, description: '路径局部坐标'},
              handleType: {type: 'string', enum: handleTypes},
              handles: {
                type: 'object',
                description: '生效的手柄偏移，相对控制点的局部坐标',
                properties: {left: vec3Schema, right: vec3Schema},
                required: ['left', 'right'],
              },
              tilt: {type: 'number', description: '倾斜角，单位为度'},
              u: {type: 'number', description: '控制点生效的进度，范围 0 到 1'},
              timing: {
                type: 'string',
                enum: ['fixed', 'auto', 'explicit'],
                description: '端点固定、按弧长计算或手动指定',
              },
            },
            required: [
              'pointKey',
              'position',
              'handleType',
              'handles',
              'tilt',
              'u',
              'timing',
            ],
          },
        },
      },
      required: [
        'pathId',
        'revision',
        'closed',
        'progress',
        'transform',
        'points',
      ],
    },
    errorCodes: [
      'API_DISPOSED',
      'INVALID_ARGUMENT',
      'INVALID_ID_KIND',
      'OBJECT_NOT_FOUND',
      'INVALID_STATE',
    ],
    validate: (input) => ({
      pathId: requireString(
        requireKnownFields(input, {pathId: pathIdProperty}),
        'pathId',
      ),
    }),
    execute: async ({pathId}) => {
      runtime.assertActive()
      const key = resolveRegisteredPathKey(runtime.sheet, pathId)
      const id = formatSceneObjectId('path', key)
      const meta = getSceneSheetObject(id)
      if (!meta)
        throw new AgentApiError('INVALID_STATE', `路径尚未挂载: ${pathId}`)
      const entries = parsePathPoints(meta.value.points)
      const transform = readPathTransform(meta)
      const us = effectiveUs(entries, buildWorldPathCurve(entries, transform))
      const handles = pathHandles(entries)
      return {
        pathId: id,
        revision: runtime.revision,
        closed: isPathClosed(entries),
        progress: meta.value.progress,
        transform,
        points: entries.map((point, index) => ({
          pointKey: point.key,
          position: point.position,
          handleType: pathHandleType(point),
          handles: handles[index]!,
          tilt: point.tilt ?? 0,
          u: us[index]!,
          timing: !isPathPointTimingEditable(entries, index)
            ? 'fixed'
            : point.u === undefined
              ? 'auto'
              : 'explicit',
        })),
      }
    },
  })

  registry.register<SampleArgs, {position: Vec3}>({
    name: 'paths.sample',
    kind: 'query',
    stateDomain: 'project',
    undoable: 'none',
    inputSchema: {
      type: 'object',
      properties: {
        pathId: pathIdProperty,
        u: {type: 'number', description: '全程进度(0~1,超出按边界夹取)'},
      },
      required: ['pathId', 'u'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        position: {...vec3Schema, description: '世界坐标采样点'},
      },
      required: ['position'],
    },
    errorCodes: [
      'API_DISPOSED',
      'INVALID_ARGUMENT',
      'INVALID_ID_KIND',
      'OBJECT_NOT_FOUND',
      'INVALID_STATE',
    ],
    validate: (value) => {
      const args = requireObject(value)
      return {
        pathId: requireString(args, 'pathId'),
        u: requireFiniteNumber(args.u, 'u'),
      }
    },
    execute: async (args) => {
      runtime.assertActive()
      // 只探测不创建:注册表清单与已登记采样器,都不落实 meta 对象
      const key = resolveRegisteredPathKey(runtime.sheet, args.pathId)
      const sampler = getPathSampler(key)
      if (!sampler) {
        throw new AgentApiError(
          'INVALID_STATE',
          `路径已登记但尚未挂载,无法采样: ${args.pathId}`,
          {details: {objectId: args.pathId}},
        )
      }
      const out = new Vector3()
      const u = Math.min(1, Math.max(0, args.u))
      if (!sampler(u, out)) {
        throw new AgentApiError(
          'INVALID_STATE',
          `路径没有控制点,无法采样: ${args.pathId}`,
          {details: {objectId: args.pathId}},
        )
      }
      return {position: {x: out.x, y: out.y, z: out.z}}
    },
  })

  // —— 路径编辑会话(session 域,不进项目历史)——

  registry.register<{pathId: string}, void>({
    name: 'paths.session.startEditing',
    kind: 'mutation',
    stateDomain: 'session',
    undoable: 'none',
    inputSchema: {
      type: 'object',
      properties: {pathId: pathIdProperty},
      required: ['pathId'],
      additionalProperties: false,
    },
    outputSchema: voidOutput,
    errorCodes: [
      'API_DISPOSED',
      'INVALID_ARGUMENT',
      'INVALID_ID_KIND',
      'OBJECT_NOT_FOUND',
      'SCENE_UNAVAILABLE',
    ],
    validate: (value) => ({
      pathId: requireString(requireObject(value), 'pathId'),
    }),
    execute: async (args) => {
      runtime.assertActive()
      const key = resolveRegisteredPathKey(runtime.sheet, args.pathId)
      requireHandler(runtime, 'startPathEditing')({pathKey: key})
    },
  })

  registry.register<Record<string, unknown>, void>({
    name: 'paths.session.exitEditing',
    kind: 'mutation',
    stateDomain: 'session',
    undoable: 'none',
    inputSchema: {type: 'object', additionalProperties: false},
    outputSchema: voidOutput,
    errorCodes: ['API_DISPOSED', 'INVALID_ARGUMENT', 'SCENE_UNAVAILABLE'],
    validate: (value) =>
      value === undefined || value === null ? {} : requireObject(value),
    execute: async () => {
      runtime.assertActive()
      requireHandler(runtime, 'exitPathEditing')()
      // 点选择随编辑态一并清掉:与 selection.clear 同一个 runtime
      // 清理函数(未绑定时静默跳过,同 selection.clear)
      runtime.handlers.clearPathPointSelection?.()
    },
  })

  registry.register<{pathId: string; pointKey: string}, void>({
    name: 'paths.session.selectPoint',
    kind: 'mutation',
    stateDomain: 'session',
    undoable: 'none',
    inputSchema: {
      type: 'object',
      properties: {
        pathId: pathIdProperty,
        pointKey: {type: 'string', description: '控制点 key,如 P2'},
      },
      required: ['pathId', 'pointKey'],
      additionalProperties: false,
    },
    outputSchema: voidOutput,
    errorCodes: [
      'API_DISPOSED',
      'INVALID_ARGUMENT',
      'INVALID_ID_KIND',
      'OBJECT_NOT_FOUND',
      'PATH_POINT_NOT_FOUND',
      'INVALID_STATE',
      'SCENE_UNAVAILABLE',
    ],
    validate: (value) => {
      const args = requireObject(value)
      return {
        pathId: requireString(args, 'pathId'),
        pointKey: requireString(args, 'pointKey'),
      }
    },
    execute: async (args) => {
      runtime.assertActive()
      const key = resolveRegisteredPathKey(runtime.sheet, args.pathId)
      const getState = requireHandler(runtime, 'getPathEditingState')
      if (getState().pathKey !== key) {
        throw new AgentApiError(
          'INVALID_STATE',
          `路径未在编辑,先 paths.session.startEditing: ${args.pathId}`,
          {details: {objectId: args.pathId}},
        )
      }
      // 点存在性:先探测对象(不创建),再读名单
      if (!pathExists(runtime.sheet, key)) {
        throw new AgentApiError(
          'INVALID_STATE',
          `路径已登记但对象未挂载,无法选点: ${args.pathId}`,
          {details: {objectId: args.pathId}},
        )
      }
      if (
        !readPathPoints(runtime.sheet, key).some((e) => e.key === args.pointKey)
      ) {
        throw new AgentApiError(
          'PATH_POINT_NOT_FOUND',
          `路径 ${key} 没有控制点 ${args.pointKey}`,
          {details: {pathKey: key, pointKey: args.pointKey}},
        )
      }
      requireHandler(
        runtime,
        'selectPathPoint',
      )({
        pathKey: key,
        pointKey: args.pointKey,
      })
    },
  })
}
