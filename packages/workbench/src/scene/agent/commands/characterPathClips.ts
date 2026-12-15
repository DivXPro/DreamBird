import type {ISheet} from '@dreamerbird/core'
import {__private} from '@dreamerbird/core'
import {privateAPI} from '@dreamerbird/core'
import {readCharacterPathChoices, readScenePaths} from '../../characterPaths'
import {
  addCharacterPathClip,
  removeCharacterPathClip,
  updateCharacterPathClip,
} from '../../characterPaths/storage'
import type {CharacterPathTrackObject} from '../../characterPaths/storage'
import {
  CharacterPathClipOverlapError,
  CharacterPathClipRangeError,
  parseCharacterPathTimeline,
} from '../../characterPaths/timeline'
import {type ProgressKey, validCurve} from '../../characterPaths/progress'
import type {CharacterPathClip} from '../../characterPaths/timeline'
import {migratedPathTrack} from '../../characterPaths/migration'
import {AgentApiError} from '../errors'
import {formatSceneObjectId} from '../objectIds'
import {
  listSceneObjectKeys,
  resolveRegisteredPathKey,
  resolveSceneSheetObject,
} from '../objectResolver'
import type {AgentCommandRegistry} from '../registry'
import type {AgentRuntime} from '../runtime'
import type {JsonSchema, SceneObjectId} from '../types'
import {
  requireBoolean,
  requireKnownFields,
  requireFiniteNumber,
  requireObject,
  requireString,
} from '../validation'

type ClipTiming = {startMs: number; durationMs: number}
type ClipOrientation = boolean | null
type ClipDetails = ClipTiming & {
  progressCurve?: ProgressKey[]
  pathId: string
  orient?: ClipOrientation
}
type ClipWrite = {objectId: string; expectedRevision?: number}
type ClipSummary = ClipTiming & {
  progressCurve: ProgressKey[]
  clipId: string
  pathId: SceneObjectId | null
  orient: ClipOrientation
}

export type CharacterPathClipsApi = {
  list(args: {objectId: string}): Promise<{clips: ClipSummary[]}>
  insert(
    args: ClipWrite & ClipDetails,
  ): Promise<{revision: number; clipId: string}>
  update(
    args: ClipWrite & Partial<ClipDetails> & {clipId: string},
  ): Promise<{revision: number}>
  remove(args: ClipWrite & {clipId: string}): Promise<{revision: number}>
}

const objectId = {type: 'string', description: '带 model: 前缀的角色 ID'}
const clipId = {type: 'string', description: '角色路径片段 ID'}
const revision = {type: 'number'}
function readCurve(value: unknown, unwrapped = false) {
  if (value === undefined) return undefined
  if (!validCurve(value, unwrapped))
    throw new AgentApiError(
      'INVALID_ARGUMENT',
      '进度曲线须从 0 到 1 严格递增，进度值限于 0–100。',
    )
  return value
}
const clipProperties = {
  progressCurve: {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        time: {type: 'number', minimum: 0, maximum: 1},
        value: {type: 'number', minimum: 0, maximum: 100},
        interpolation: {type: 'string', enum: ['linear', 'hold', 'bezier']},
        handles: {type: 'array', items: {type: 'number'}},
      },
      required: ['time', 'value', 'interpolation'],
    },
  },
  pathId: {type: 'string', description: '带 path: 前缀的路径对象 ID'},
  startMs: {
    type: 'number',
    minimum: 0,
    description: '片段开始时间，单位为毫秒',
  },
  durationMs: {
    type: 'number',
    exclusiveMinimum: 0,
    description: '片段持续时间，单位为毫秒',
  },
  orient: {
    oneOf: [{type: 'boolean'}, {type: 'null'}],
    description: '是否沿路径切线转身，null 表示继承角色设置',
  },
}
// Imported progress can run past 100% on a closed path. Let an agent
// round-trip those keys without loosening validation for ordinary clips.
const editableCurve = {
  ...clipProperties.progressCurve,
  items: {
    ...clipProperties.progressCurve.items,
    properties: {
      ...clipProperties.progressCurve.items.properties,
      value: {
        type: 'number',
        description: '进度值为 0–100，已迁移的跨圈片段可保留范围外的进度值。',
      },
    },
  },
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

function resolveCharacter(
  runtime: AgentRuntime,
  id: string,
): CharacterPathTrackObject {
  runtime.assertCurrent()
  const model = resolveSceneSheetObject(runtime.sheet, id, 'model')
  if (!model) throw new AgentApiError('INVALID_STATE', `模型未挂载: ${id}`)
  if (typeof model.value.characterPathClips !== 'string') {
    throw new AgentApiError('INVALID_STATE', `模型不支持角色路径片段: ${id}`)
  }
  return model as CharacterPathTrackObject
}

function readClips(
  model: CharacterPathTrackObject,
): readonly CharacterPathClip[] {
  const state = parseCharacterPathTimeline(
    migratedPathTrack(model) ?? model.value.characterPathClips,
  )
  if (state.kind === 'invalid') {
    throw new AgentApiError('INVALID_STATE', '角色路径片段数据无法解析')
  }
  return state.document.clips
}

function findClip(
  model: CharacterPathTrackObject,
  id: string,
): CharacterPathClip {
  const clip = readClips(model).find((entry) => entry.id === id)
  if (!clip)
    throw new AgentApiError('INVALID_ARGUMENT', `角色路径片段不存在: ${id}`)
  return clip
}

function requireUsablePath(sheet: ISheet, id: string): string {
  const objectKey = resolveRegisteredPathKey(sheet, id)
  if (
    !readCharacterPathChoices(sheet).some(
      (entry) => entry.pathKey === objectKey,
    )
  ) {
    throw new AgentApiError('INVALID_STATE', `角色路径没有可用的曲线: ${id}`)
  }
  return objectKey
}

function readOrient(
  args: Record<string, unknown>,
  model: CharacterPathTrackObject,
) {
  if (args.orient === undefined || args.orient === null) return args.orient
  const orient = requireBoolean(args, 'orient')
  if (!orient) return false
  const config = __private.propTypeUtils.getPropConfigByPath(
    privateAPI(model).template.staticConfig,
    ['characterPathOrient'],
  )
  if (config?.type !== 'boolean' || config.hidden) {
    throw new AgentApiError('INVALID_ARGUMENT', '模型不支持沿角色路径转身')
  }
  return true
}

function optionalNumber(args: Record<string, unknown>, key: string) {
  return args[key] === undefined
    ? undefined
    : requireFiniteNumber(args[key], key)
}

function editTimeline<T>(edit: () => T): T {
  try {
    return edit()
  } catch (error) {
    if (error instanceof CharacterPathClipOverlapError) {
      throw new AgentApiError('INVALID_STATE', '角色路径片段与其他片段重叠')
    }
    if (error instanceof CharacterPathClipRangeError) {
      throw new AgentApiError('INVALID_ARGUMENT', '角色路径片段时间范围无效')
    }
    throw error
  }
}

export function registerCharacterPathClipCommands(
  registry: AgentCommandRegistry,
  runtime: AgentRuntime,
) {
  registry.register({
    name: 'characterPathClips.list',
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
        clips: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              clipId,
              ...clipProperties,
              progressCurve: editableCurve,
              pathId: {
                oneOf: [clipProperties.pathId, {type: 'null'}],
                description: '原路径已删除时返回 null，需指定新路径重新绑定',
              },
            },
            required: ['clipId', 'pathId', 'startMs', 'durationMs', 'orient'],
          },
        },
      },
      required: ['clips'],
    },
    errorCodes: errors,
    validate: (value) => requireString(requireObject(value), 'objectId'),
    execute: async (id): Promise<{clips: ClipSummary[]}> => {
      const clips = readClips(resolveCharacter(runtime, id))
      if (clips.length === 0) return {clips: []}
      const paths = listSceneObjectKeys(runtime.sheet, 'path').length
        ? readScenePaths(runtime.sheet)
        : []
      const pathsById = new Map(
        paths.map((path) => [
          path.characterPathId,
          formatSceneObjectId('path', path.pathKey),
        ]),
      )
      return {
        clips: clips.map((clip) => ({
          clipId: clip.id,
          pathId: pathsById.get(clip.pathId) ?? null,
          startMs: clip.startMs,
          durationMs: clip.endMs - clip.startMs,
          orient: clip.orient,
          progressCurve: clip.progressCurve.map((k) => ({
            ...k,
            ...(k.handles
              ? {handles: [...k.handles] as ProgressKey['handles']}
              : {}),
          })),
        })),
      }
    },
  })

  // 项目版本号在提交后的下一帧更新。
  let pendingEdit = Promise.resolve()

  function registerEdit(
    name: 'insert' | 'update' | 'remove',
    properties: Record<string, JsonSchema>,
    required: string[],
    edit: (
      args: Record<string, unknown>,
      model: CharacterPathTrackObject,
    ) => {clipId?: string} | undefined,
  ) {
    const inputProperties = {
      objectId,
      expectedRevision: revision,
      ...properties,
    }
    registry.register({
      name: `characterPathClips.${name}`,
      kind: 'mutation',
      stateDomain: 'project',
      undoable: 'single-step',
      completion: 'committed',
      inputSchema: {
        type: 'object',
        properties: inputProperties,
        required: ['objectId', ...required],
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: name === 'insert' ? {revision, clipId} : {revision},
        required: name === 'insert' ? ['revision', 'clipId'] : ['revision'],
      },
      errorCodes: errors,
      validate: (value) => {
        const args = requireKnownFields(value, inputProperties)
        return {
          args,
          objectId: requireString(args, 'objectId'),
          expectedRevision: optionalNumber(args, 'expectedRevision'),
        }
      },
      execute: ({args, objectId, expectedRevision}) => {
        const operation = pendingEdit.then(async () => {
          const model = resolveCharacter(runtime, objectId)
          if (expectedRevision !== undefined)
            runtime.assertRevision(expectedRevision)
          const result = editTimeline(() => edit(args, model))
          return result
            ? {...result, revision: await runtime.nextRevision()}
            : {revision: runtime.revision}
        })
        pendingEdit = operation.then(
          () => undefined,
          () => undefined,
        )
        return operation
      },
    })
  }

  registerEdit(
    'insert',
    clipProperties,
    ['pathId', 'startMs', 'durationMs'],
    (args, model) => {
      const startMs = requireFiniteNumber(args.startMs, 'startMs')
      const durationMs = requireFiniteNumber(args.durationMs, 'durationMs')
      const pathKey = requireUsablePath(
        runtime.sheet,
        requireString(args, 'pathId'),
      )
      const orient = readOrient(args, model)
      readClips(model)
      const clip = addCharacterPathClip(model, {
        pathKey,
        startMs,
        endMs: startMs + durationMs,
        orient,
        progressCurve: readCurve(args.progressCurve),
      })
      return {clipId: clip.id}
    },
  )

  registerEdit(
    'update',
    {clipId, ...clipProperties, progressCurve: editableCurve},
    ['clipId'],
    (args, model) => {
      const existing = findClip(model, requireString(args, 'clipId'))
      const startMs = optionalNumber(args, 'startMs') ?? existing.startMs
      const durationMs = optionalNumber(args, 'durationMs')
      const orient = readOrient(args, model)
      if (
        args.pathId === undefined &&
        startMs === existing.startMs &&
        durationMs === undefined &&
        orient === undefined &&
        args.progressCurve === undefined
      ) {
        return undefined
      }
      const endMs =
        startMs === existing.startMs && durationMs === undefined
          ? existing.endMs
          : startMs + (durationMs ?? existing.endMs - existing.startMs)
      const existingPath = readScenePaths(runtime.sheet).find(
        (path) => path.characterPathId === existing.pathId,
      )
      if (args.pathId === undefined && !existingPath) {
        throw new AgentApiError(
          'INVALID_STATE',
          `角色路径已失效: ${existing.pathKey}`,
        )
      }
      const pathId =
        args.pathId === undefined && existingPath
          ? formatSceneObjectId('path', existingPath.pathKey)
          : requireString(args, 'pathId')
      const pathKey = requireUsablePath(runtime.sheet, pathId)
      updateCharacterPathClip(model, existing.id, {
        pathKey: args.pathId === undefined ? undefined : pathKey,
        startMs,
        endMs,
        orient,
        progressCurve: readCurve(args.progressCurve, existing.unwrapped),
      })
      return {}
    },
  )

  registerEdit('remove', {clipId}, ['clipId'], (args, model) => {
    const existing = findClip(model, requireString(args, 'clipId'))
    removeCharacterPathClip(model, existing.id)
    return {}
  })
}
