import type {ISheetObject} from '@dreamerbird/core'
import type {ViewportSettings} from '../../viewportSettings'
import {AgentApiError} from '../errors'
import type {AgentCommandRegistry} from '../registry'
import type {AgentRuntime} from '../runtime'
import {resolveSceneObjectId} from '../runtime/objectRuntime'
import type {SceneObjectId} from '../types'
import {requireFiniteNumber, requireKnownFields} from '../validation'

type Point = {x: number; y: number}
type Rect = Point & {width: number; height: number}
type Hits = {objectIds: SceneObjectId[]}
type Workspace = ViewportSettings & {
  width: number
  height: number
  canPick: boolean
}
export type WorkspaceApi = {
  getWorkspace(): Promise<Workspace>
  setWorkspace(patch: Partial<ViewportSettings>): Promise<Workspace>
}
export type PickingApi = {
  pick(args: Point): Promise<Hits>
  box(args: Rect): Promise<Hits>
}
declare module '../runtime' {
  interface AgentSceneRuntimeHandlers {
    workspace(patch?: Partial<ViewportSettings>): Workspace
    viewportHits(area: Point | Rect): ISheetObject<any>[]
  }
}

const options = {
  pivot: ['median', 'active', 'cursor', 'individual'],
  orientation: ['global', 'local'],
  snapTarget: ['increment', 'vertex', 'edge', 'face'],
}
const settings = {
  cursor: {
    type: 'array',
    minItems: 3,
    maxItems: 3,
    items: {type: 'number'},
    description: '世界坐标 [x,y,z]',
  },
  pivot: {type: 'string', enum: options.pivot},
  orientation: {type: 'string', enum: options.orientation},
  snap: {type: 'boolean'},
  snapTarget: {type: 'string', enum: options.snapTarget},
  step: {type: 'number', minimum: 0.001},
  proportional: {type: 'boolean'},
  radius: {type: 'number', minimum: 0.001, maximum: 10000},
}
const errors = [
  'API_DISPOSED',
  'API_NOT_READY',
  'SCENE_UNAVAILABLE',
  'INVALID_ARGUMENT',
  'INVALID_STATE',
] as const

function patch(value: unknown): Partial<ViewportSettings> {
  const args = requireKnownFields(value, settings)
  if (!Object.keys(args).length)
    throw new AgentApiError('INVALID_ARGUMENT', '至少提供一项工作区设置')
  for (const [key, v] of Object.entries(args)) {
    switch (key) {
      case 'cursor':
        if (
          Array.isArray(v) &&
          v.length === 3 &&
          Array.from(v).every(Number.isFinite)
        )
          continue
        break
      case 'proportional':
      case 'snap':
        if (typeof v === 'boolean') continue
        break
      case 'step':
      case 'radius':
        if (
          requireFiniteNumber(v, key) >= 0.001 &&
          (key === 'step' || Number(v) <= 10000)
        )
          continue
        break
      case 'pivot':
      case 'orientation':
      case 'snapTarget':
        if (typeof v === 'string' && options[key].includes(v)) continue
    }
    throw new AgentApiError('INVALID_ARGUMENT', '无效的工作区设置: ' + key)
  }
  return {
    ...args,
    ...(Array.isArray(args.cursor) && {
      cursor: [...args.cursor] as ViewportSettings['cursor'],
    }),
  }
}

export function registerWorkspaceCommands(
  registry: AgentCommandRegistry,
  runtime: AgentRuntime,
) {
  const properties = {
    ...settings,
    width: {type: 'number'},
    height: {type: 'number'},
    canPick: {type: 'boolean'},
  }
  const outputSchema = {
    type: 'object',
    properties,
    required: Object.keys(properties),
  }
  const workspace = (changes?: Partial<ViewportSettings>) => {
    runtime.assertCurrent()
    const handler = runtime.handlers.workspace
    if (!handler) throw new AgentApiError('SCENE_UNAVAILABLE', '视口未挂载')
    const result = handler(changes)
    return {...result, cursor: [...result.cursor] as ViewportSettings['cursor']}
  }
  registry.register({
    name: 'view.getWorkspace',
    kind: 'query',
    stateDomain: 'session',
    undoable: 'none',
    inputSchema: {type: 'object', properties: {}, additionalProperties: false},
    outputSchema,
    errorCodes: errors,
    validate: (value) => requireKnownFields(value ?? {}, {}),
    execute: async () => workspace(),
  })
  registry.register({
    name: 'view.setWorkspace',
    kind: 'mutation',
    stateDomain: 'session',
    undoable: 'none',
    inputSchema: {
      type: 'object',
      properties: settings,
      minProperties: 1,
      additionalProperties: false,
    },
    outputSchema,
    errorCodes: errors,
    validate: patch,
    execute: async (changes) => workspace(changes),
  })

  const axis = {
    type: 'number',
    minimum: 0,
    maximum: 1,
    description: '以画布左上角为原点的归一化坐标',
  }
  const length = {type: 'number', exclusiveMinimum: 0, maximum: 1}
  for (const box of [false, true]) {
    const fields = {
      x: axis,
      y: axis,
      ...(box && {width: length, height: length}),
    }
    registry.register<Point | Rect, Hits>({
      name: box ? 'selection.box' : 'selection.pick',
      kind: 'query',
      stateDomain: 'session',
      undoable: 'none',
      inputSchema: {
        type: 'object',
        properties: fields,
        required: Object.keys(fields),
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: {
          objectIds: {
            type: 'array',
            items: {type: 'string'},
            description: '按拾取优先级返回，不改变选择',
          },
        },
        required: ['objectIds'],
      },
      errorCodes: errors,
      validate(value) {
        const args = requireKnownFields(value, fields)
        const x = requireFiniteNumber(args.x, 'x')
        const y = requireFiniteNumber(args.y, 'y')
        if (x < 0 || x > 1 || y < 0 || y > 1)
          throw new AgentApiError('INVALID_ARGUMENT', '坐标须在 0 到 1 之间')
        if (!box) return {x, y}
        const width = requireFiniteNumber(args.width, 'width')
        const height = requireFiniteNumber(args.height, 'height')
        if (width <= 0 || height <= 0 || x + width > 1 || y + height > 1)
          throw new AgentApiError(
            'INVALID_ARGUMENT',
            '选框必须位于视口内且具有正面积',
          )
        return {x, y, width, height}
      },
      async execute(area) {
        runtime.assertCurrent()
        const pick = runtime.handlers.viewportHits
        if (!pick) throw new AgentApiError('SCENE_UNAVAILABLE', '视口未挂载')
        const ids = new Set<SceneObjectId>()
        for (const object of pick(area)) {
          const id = resolveSceneObjectId(object)
          if (id) ids.add(id)
        }
        return {objectIds: [...ids]}
      },
    })
  }
}
