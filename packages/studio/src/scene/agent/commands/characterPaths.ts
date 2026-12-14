import {
  evaluateCharacterPath,
  setCharacterPathBinding,
} from '../../characterPaths'
import {migratedPathTrack} from '../../characterPaths/migration'
import {AgentApiError} from '../errors'
import {formatSceneObjectId} from '../objectIds'
import {
  resolveRegisteredPathKey,
  resolveSceneSheetObject,
} from '../objectResolver'
import type {AgentCommandRegistry} from '../registry'
import {assertStaticPropsWritable} from '../propAccess'
import type {AgentRuntime} from '../runtime'
import type {JsonSchema, SceneObjectId} from '../types'
import {
  requireBoolean,
  requireFiniteNumber,
  requireObject,
  requireString,
} from '../validation'

export type CharacterPathState = {
  status: 'unbound' | 'missing' | 'active'
  pathId?: SceneObjectId
  orient: boolean
  progress: number
  offset: number
  influence: number
  tilt: boolean
}

export type CharacterPathsApi = {
  get(args: {objectId: string}): Promise<CharacterPathState>
  bind(args: {
    objectId: string
    pathId: string
    orient?: boolean
    offset?: number
    influence?: number
    tilt?: boolean
    expectedRevision?: number
  }): Promise<{revision: number}>
  unbind(args: {
    objectId: string
    expectedRevision?: number
  }): Promise<{revision: number}>
}

function resolveCharacter(runtime: AgentRuntime, objectId: string) {
  runtime.assertCurrent()
  const model = resolveSceneSheetObject(runtime.sheet, objectId, 'model')
  if (!model)
    throw new AgentApiError('INVALID_STATE', `模型未挂载: ${objectId}`)
  if (typeof model.value.characterPathClips !== 'string') {
    throw new AgentApiError('INVALID_STATE', `模型不支持角色路径: ${objectId}`)
  }
  return model
}

const objectId = {type: 'string', description: '带 model: 前缀的角色 ID'}
const expectedRevision = {type: 'number'}
const offset: JsonSchema = {
  type: 'number',
  minimum: -100,
  maximum: 100,
  description: '路径进度偏移，单位为百分点',
}
const influence: JsonSchema = {
  type: 'number',
  minimum: 0,
  maximum: 1,
  description: '路径对位置和朝向的影响权重',
}
const tilt: JsonSchema = {
  type: 'boolean',
  description: '跟随路径坡度与控制点倾斜',
}

function optionalBoundedNumber(
  args: Record<string, unknown>,
  key: string,
  minimum: number,
  maximum: number,
): number | undefined {
  if (args[key] === undefined) return undefined
  const value = requireFiniteNumber(args[key], key)
  if (value < minimum || value > maximum) {
    throw new AgentApiError(
      'INVALID_ARGUMENT',
      `${key} 必须在 ${minimum} 到 ${maximum} 之间`,
    )
  }
  return value
}

const errors = [
  'API_DISPOSED',
  'API_NOT_READY',
  'INVALID_ARGUMENT',
  'INVALID_ID_KIND',
  'OBJECT_NOT_FOUND',
  'INVALID_STATE',
  'REVISION_CONFLICT',
] as const

export function registerCharacterPathCommands(
  registry: AgentCommandRegistry,
  runtime: AgentRuntime,
) {
  registry.register({
    name: 'characterPaths.get',
    kind: 'query',
    stateDomain: 'project',
    undoable: 'none',
    inputSchema: {
      type: 'object',
      properties: {objectId},
      required: ['objectId'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        status: {type: 'string', enum: ['unbound', 'missing', 'active']},
        pathId: {type: 'string', description: '带 path: 前缀的路径对象 ID'},
        orient: {type: 'boolean'},
        offset,
        influence,
        tilt,
        progress: {
          type: 'number',
          description: '当前时间轴求值的路径进度（0–100）',
        },
      },
      required: ['status', 'orient', 'progress', 'offset', 'influence', 'tilt'],
    },
    errorCodes: errors,
    validate: (value) => requireString(requireObject(value), 'objectId'),
    execute: async (id): Promise<CharacterPathState> => {
      const model = resolveCharacter(runtime, id)
      const values = model.value
      const evaluation = evaluateCharacterPath(runtime.sheet, {
        ...values,
        characterPathClips:
          migratedPathTrack(model) ?? values.characterPathClips,
      })
      return {
        status: evaluation.status,
        ...(evaluation.status !== 'unbound' && evaluation.pathKey
          ? {pathId: formatSceneObjectId('path', evaluation.pathKey)}
          : {}),
        orient:
          evaluation.status === 'active'
            ? evaluation.orient
            : values.characterPathModelOrient ??
              values.characterPathOrient ??
              true,
        progress: evaluation.status === 'active' ? evaluation.progress : 0,
        offset: values.characterPathOffset ?? 0,
        influence: values.characterPathInfluence ?? 1,
        tilt: values.characterPathTilt ?? false,
      }
    },
  })

  for (const bind of [true, false]) {
    registry.register({
      name: bind ? 'characterPaths.bind' : 'characterPaths.unbind',
      kind: 'mutation',
      stateDomain: 'project',
      undoable: 'single-step',
      completion: 'committed',
      inputSchema: {
        type: 'object',
        properties: {
          objectId,
          expectedRevision,
          ...(bind
            ? {
                pathId: {
                  type: 'string',
                  description: '带 path: 前缀的路径对象 ID',
                },
                orient: {
                  type: 'boolean',
                  description: '是否沿路径切向转身，省略时沿用当前设置',
                },
                offset,
                influence,
                tilt,
              }
            : {}),
        },
        required: bind ? ['objectId', 'pathId'] : ['objectId'],
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: {revision: {type: 'number'}},
        required: ['revision'],
      },
      errorCodes: errors,
      validate: (value) => {
        const args = requireObject(value)
        const id = requireString(args, 'objectId')
        const revision =
          args.expectedRevision === undefined
            ? undefined
            : requireFiniteNumber(args.expectedRevision, 'expectedRevision')
        return {
          id,
          revision,
          pathId: bind ? requireString(args, 'pathId') : undefined,
          orient:
            !bind || args.orient === undefined
              ? undefined
              : requireBoolean(args, 'orient'),
          options: bind
            ? {
                offset: optionalBoundedNumber(args, 'offset', -100, 100),
                influence: optionalBoundedNumber(args, 'influence', 0, 1),
                tilt:
                  args.tilt === undefined
                    ? undefined
                    : requireBoolean(args, 'tilt'),
              }
            : {},
        }
      },
      execute: async ({id, revision, pathId, orient, options}) => {
        const model = resolveCharacter(runtime, id)
        const {offset, influence, tilt} = options
        const orientProp =
          model.value.characterPathModelOrient === undefined
            ? 'characterPathOrient'
            : 'characterPathModelOrient'
        assertStaticPropsWritable(model, {
          ...(orient === undefined ? {} : {[orientProp]: orient}),
          ...(offset === undefined ? {} : {characterPathOffset: offset}),
          ...(influence === undefined
            ? {}
            : {characterPathInfluence: influence}),
          ...(tilt === undefined ? {} : {characterPathTilt: tilt}),
        })
        if (revision !== undefined) runtime.assertRevision(revision)
        const pathKey = pathId
          ? resolveRegisteredPathKey(runtime.sheet, pathId)
          : ''
        if (!pathKey && !model.value.characterPathClips)
          return {revision: runtime.revision}
        const result = setCharacterPathBinding(model, {
          pathKey,
          orient,
          ...options,
        })
        if (!result.ok) throw new AgentApiError('INVALID_STATE', result.message)
        return {revision: await runtime.nextRevision()}
      },
    })
  }
}
