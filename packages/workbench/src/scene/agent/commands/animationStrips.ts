import {
  packTransform,
  unpackTransform,
  needsBake,
} from '../../animationStrips/transformConversion'
import {
  properties as transformProperties,
  axes,
  type TransformProperty,
} from '../../animationStrips/transformKeys'
import {boneMaskPresets} from '../../animationStrips/boneMask'
import {isPlaybackCurve} from '../../animationStrips/playbackCurve'
import {val} from '@dreamerbird/core'
import {
  AnimationStripOverlapError,
  AnimationStripRangeError,
  findAnimationStrip,
  parseAnimationTracks,
  isAnimationTrackBlend,
  isAnimationStripBlend,
  stripEndMs,
} from '../../animationStrips/model'
import type {
  AnimationStrip,
  AnimationStripTiming,
  AnimationStripBlend,
  AnimationTrackBlend,
  AnimationTrack,
  AnimationTrackKind,
  ObjectAnimationChannel,
} from '../../animationStrips/model'
import {
  addAnimationTrack,
  commitAnimationStripRootMotion,
  commitAnimationStripBlend,
  commitAnimationTrackBlend,
  commitAnimationStripTiming,
  insertAnimationStrip,
  insertObjectAnimationStrip,
  moveAnimationStripToTrack,
  removeAnimationStrip,
  removeAnimationTrack,
} from '../../animationStrips/storage'
import type {AnimationTracksObject} from '../../animationStrips/storage'
import {readAnimationDuration} from '../../animationStrips/assetDuration'
import type {AnimationEntry} from '../../assetLibrary/types'
import {getRootMotionInfo, inspectRootMotion} from '../../rootMotion/registry'
import type {RootMotionInspection} from '../../rootMotion/inspection'
import type {RootMotionInfo} from '../../rootMotion/registry'
import type {RootMotionSettings} from '../../rootMotion/types'
import {AgentApiError} from '../errors'
import {resolveSceneSheetObject} from '../objectResolver'
import type {AgentCommandRegistry} from '../registry'
import type {AgentRuntime} from '../runtime'
import type {JsonSchema} from '../types'
import {
  requireBoolean,
  requireKnownFields,
  requireFiniteNumber,
  requireObject,
  requireString,
} from '../validation'
import {resolveModelRig} from './animations'
import {
  readRootMotion,
  rootMotionSchema,
  rootMotionInfoSchema,
  rootMotionInspectionSchema,
} from './rootMotion'

type ListedTrack = Omit<AnimationTrack, 'strips'> & {
  strips: (AnimationStrip & {rootMotionInfo?: RootMotionInfo})[]
}

export type AnimationStripsApi = {
  packTransform(args: {
    objectId: string
    propPath?: [TransformProperty, (typeof axes)[number]?]
    expectedRevision?: number
  }): Promise<{
    revision: number
    trackId: string
    stripId: string
    startMs: number
    endMs: number
  }>
  unpackTransform(args: {
    objectId: string
    stripId: string
    allowBake?: boolean
    expectedRevision?: number
  }): Promise<{revision: number; mode: 'restore' | 'bake'}>
  list(args: {
    objectId: string
    includeRootMotionInfo?: boolean
  }): Promise<{tracks: ListedTrack[]}>
  inspectRootMotion(args: {
    objectId: string
    stripId: string
    timeMs: number
  }): Promise<RootMotionInspection>
  createTrack(args: {
    objectId: string
    kind: AnimationTrackKind
    expectedRevision?: number
  }): Promise<{revision: number; trackId: string}>
  removeTrack(args: {
    objectId: string
    trackId: string
    expectedRevision?: number
  }): Promise<{revision: number}>
  insert(
    args: {
      objectId: string
      startMs: number
      sourceInMs?: number
      repeat?: number
      playbackCurve?: AnimationStrip['playbackCurve']
      expectedRevision?: number
    } & (
      | ({
          assetId: string
          objectChannels?: never
          sourceOutMs?: number
          rootMotion?: RootMotionSettings
          stripBlend?: AnimationStripBlend
        } & (
          | {trackId?: string; trackBlend?: never}
          | {trackId?: never; trackBlend: AnimationTrackBlend}
        ))
      | {
          assetId?: never
          rootMotion?: never
          trackId?: string
          trackBlend?: never
          stripBlend?: never
          objectChannels: ObjectAnimationChannel[]
          sourceOutMs: number
        }
    ),
  ): Promise<{
    revision: number
    trackId: string
    stripId: string
    startMs: number
    endMs: number
  }>
  updateTiming(
    args: Omit<AnimationStripTiming, keyof AnimationStripBlend> & {
      objectId: string
      stripId: string
      expectedRevision?: number
    },
  ): Promise<{revision: number}>
  setTrackBlend(
    args: AnimationTrackBlend & {
      objectId: string
      trackId: string
      expectedRevision?: number
    },
  ): Promise<{revision: number}>
  setStripBlend(
    args: AnimationStripBlend & {
      objectId: string
      stripId: string
      expectedRevision?: number
    },
  ): Promise<{revision: number}>
  setRootMotion(args: {
    objectId: string
    stripId: string
    rootMotion: RootMotionSettings
    expectedRevision?: number
  }): Promise<{revision: number}>
  moveToTrack(args: {
    objectId: string
    stripId: string
    trackId: string
    startMs?: number
    expectedRevision?: number
  }): Promise<{revision: number}>
  remove(args: {
    objectId: string
    stripId: string
    expectedRevision?: number
  }): Promise<{revision: number}>
}

const string = {type: 'string'}
const number = {type: 'number'}
const kinds = ['bone', 'object'] as const
const channels = ['position', 'quaternion', 'scale'] as const
const channelSchema = {
  type: 'array',
  minItems: 1,
  uniqueItems: true,
  items: {type: 'string', enum: channels},
}
const influence = {type: 'number', minimum: 0, maximum: 1}
const trackBlendFields = {
  influence,
  mute: {type: 'boolean'},
  solo: {type: 'boolean'},
  blend: {enum: ['replace', 'additive']},
}
const stripBlendFields = {
  mask: {
    description:
      '骨骼区域或按模型骨骼名指定的权重，未指定的骨骼权重为 0。使用 full 清除遮罩。',
    oneOf: [
      {type: 'string', enum: boneMaskPresets},
      {
        type: 'object',
        required: ['weights'],
        additionalProperties: false,
        properties: {
          weights: {
            type: 'object',
            minProperties: 1,
            maxProperties: 512,
            propertyNames: {
              pattern: '\\S',
              not: {enum: ['__proto__', 'prototype', 'constructor']},
            },
            additionalProperties: influence,
          },
        },
      },
    ],
  },
  autoCrossfade: {
    type: 'boolean',
    description: '在上层片段与下层错开重叠时自动交叉淡化',
  },
  influence,
  blendInMs: {type: 'number', minimum: 0},
  blendOutMs: {type: 'number', minimum: 0},
}
const timingProperties = {
  playbackCurve: {
    type: 'array',
    minItems: 4,
    maxItems: 4,
    items: {type: 'number', minimum: 0, maximum: 1},
    description:
      '每轮播放的三次贝塞尔控制点 [x1,y1,x2,y2]。省略时保留原曲线，[0,0,1,1] 恢复线性播放。',
  },
  startMs: {type: 'number', description: '场景时间，毫秒'},
  sourceInMs: {type: 'number', description: '素材入点，毫秒'},
  sourceOutMs: {type: 'number', description: '素材出点，毫秒'},
  repeat: {
    type: 'integer',
    exclusiveMinimum: 0,
    description: '插入时默认为 1，修改时省略则保留原值',
  },
}
const timingRequired = ['startMs', 'sourceInMs', 'sourceOutMs']
const kind = {type: 'string', enum: kinds}
const revisionOutput = {
  type: 'object',
  properties: {revision: number},
  required: ['revision'],
}
const errors = [
  'API_DISPOSED',
  'API_NOT_READY',
  'INVALID_ARGUMENT',
  'INVALID_ID_KIND',
  'INVALID_STATE',
  'OBJECT_NOT_FOUND',
  'ASSET_NOT_FOUND',
  'REVISION_CONFLICT',
  'SCENE_UNAVAILABLE',
  'RESOURCE_LOAD_FAILED',
] as const

export function resolveAnimationModel(
  runtime: AgentRuntime,
  objectId: string,
): AnimationTracksObject {
  runtime.assertCurrent()
  const object = resolveSceneSheetObject(runtime.sheet, objectId, 'model')
  if (!object)
    throw new AgentApiError('INVALID_STATE', `模型未挂载: ${objectId}`)
  if (typeof object.value.animationTracks !== 'string') {
    throw new AgentApiError('INVALID_STATE', `模型不支持动画条: ${objectId}`)
  }
  return object as AnimationTracksObject
}

function tracks(object: AnimationTracksObject): AnimationTrack[] {
  const state = parseAnimationTracks(val(object.props.animationTracks))
  if (state.kind === 'invalid')
    throw new AgentApiError('INVALID_STATE', '动画轨道数据无法解析')
  return state.kind === 'tracks' ? state.document.tracks : []
}

function readTiming(
  args: Record<string, unknown>,
  fallbackRepeat: number,
): AnimationStripTiming {
  const {repeat = fallbackRepeat} = args
  const startMs = requireFiniteNumber(args.startMs, 'startMs')
  const sourceInMs = requireFiniteNumber(args.sourceInMs, 'sourceInMs')
  const sourceOutMs = requireFiniteNumber(args.sourceOutMs, 'sourceOutMs')
  if (
    startMs < 0 ||
    sourceInMs < 0 ||
    sourceOutMs <= sourceInMs ||
    typeof repeat !== 'number' ||
    !Number.isSafeInteger(repeat) ||
    repeat < 1
  ) {
    throw new AgentApiError('INVALID_ARGUMENT', '动画条时间范围或重复次数无效')
  }
  const timing: AnimationStripTiming = {
    startMs,
    sourceInMs,
    sourceOutMs,
    repeat,
  }
  if (args.playbackCurve !== undefined) {
    if (!isPlaybackCurve(args.playbackCurve))
      throw new AgentApiError(
        'INVALID_ARGUMENT',
        '播放曲线需要四个 0 到 1 之间的控制点坐标',
      )
    const [x1, y1, x2, y2] = args.playbackCurve
    timing.playbackCurve = x1 === y1 && x2 === y2 ? undefined : [x1, y1, x2, y2]
  }
  return timing
}

function findTrack(object: AnimationTracksObject, trackId: string) {
  const track = tracks(object).find((entry) => entry.id === trackId)
  if (!track)
    throw new AgentApiError('INVALID_ARGUMENT', `动画轨道不存在: ${trackId}`)
  return track
}

function assertInsertTrack(
  object: AnimationTracksObject,
  trackId: string | undefined,
  kind: AnimationTrackKind,
) {
  if (trackId === undefined) {
    tracks(object)
    return
  }
  if ((findTrack(object, trackId).kind ?? 'bone') !== kind) {
    throw new AgentApiError(
      'INVALID_ARGUMENT',
      `请选择有效的 ${kind} 轨道: ${trackId}`,
    )
  }
}

export function findStrip(object: AnimationTracksObject, stripId: string) {
  const found = findAnimationStrip(
    {version: 2, tracks: tracks(object)},
    stripId,
  )
  if (!found)
    throw new AgentApiError('INVALID_ARGUMENT', `动画条不存在: ${stripId}`)
  return found
}

function findBoneStrip(object: AnimationTracksObject, stripId: string) {
  const found = findStrip(object, stripId)
  if (found.track.kind === 'object') {
    throw new AgentApiError('INVALID_ARGUMENT', '请指定骨骼动画条')
  }
  return found
}

async function animationAsset(runtime: AgentRuntime, assetId: string) {
  const entry = await runtime.library.getEntry(assetId)
  if (!entry)
    throw new AgentApiError('ASSET_NOT_FOUND', `资产不存在: ${assetId}`)
  if (entry.kind !== 'animation') {
    throw new AgentApiError(
      'INVALID_ARGUMENT',
      `资产没有可用的动画时长: ${assetId}`,
    )
  }
  return entry
}

async function durationMs(runtime: AgentRuntime, asset: AnimationEntry) {
  try {
    return (await readAnimationDuration(asset, runtime.library)) * 1000
  } catch {
    throw new AgentApiError(
      'RESOURCE_LOAD_FAILED',
      `无法读取动画时长: ${asset.id}`,
    )
  }
}

async function stripDuration(runtime: AgentRuntime, strip: AnimationStrip) {
  return (
    strip.sourceDurationMs ??
    (await durationMs(runtime, await animationAsset(runtime, strip.assetId)))
  )
}

function currentStrip(object: AnimationTracksObject, original: AnimationStrip) {
  const found = findStrip(object, original.id)
  if (JSON.stringify(found.strip) !== JSON.stringify(original)) {
    throw new AgentApiError('INVALID_STATE', '动画条在编辑期间发生了变化')
  }
  return found
}

function insertedStrip(object: AnimationTracksObject, stripId: string) {
  const {track, strip} = findStrip(object, stripId)
  return {
    stripId,
    trackId: track.id,
    startMs: strip.startMs,
    endMs: stripEndMs(strip),
  }
}

function editTimeline<T>(edit: () => T): T {
  try {
    return edit()
  } catch (error) {
    if (error instanceof AnimationStripOverlapError) {
      throw new AgentApiError('INVALID_STATE', error.message)
    }
    if (error instanceof AnimationStripRangeError) {
      throw new AgentApiError('INVALID_ARGUMENT', error.message)
    }
    throw error
  }
}

export function registerAnimationStripCommands(
  registry: AgentCommandRegistry,
  runtime: AgentRuntime,
) {
  registry.register({
    name: 'animationStrips.list',
    kind: 'query',
    stateDomain: 'project',
    undoable: 'none',
    inputSchema: {
      type: 'object',
      properties: {
        objectId: string,
        includeRootMotionInfo: {
          type: 'boolean',
          description: '附带已完成的骨骼根运动分析',
        },
      },
      required: ['objectId'],
    },
    outputSchema: {
      type: 'object',
      required: ['tracks'],
      properties: {
        tracks: {
          type: 'array',
          items: {
            type: 'object',
            required: ['id', 'strips'],
            properties: {
              id: string,
              kind,
              ...trackBlendFields,
              strips: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['id', 'assetId', ...timingRequired],
                  properties: {
                    id: string,
                    assetId: string,
                    ...timingProperties,
                    ...stripBlendFields,
                    transformKeys: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          property: {enum: transformProperties},
                          axis: {enum: axes},
                          keys: {type: 'array', items: {type: 'object'}},
                        },
                      },
                    },
                    transformOffsetMs: number,
                    objectChannels: channelSchema,
                    sourceDurationMs: number,
                    actionId: string,
                    rootMotion: rootMotionSchema,
                    rootMotionInfo: rootMotionInfoSchema,
                  },
                },
              },
            },
          },
        },
      },
    },
    errorCodes: errors,
    validate: (value) => {
      const args = requireObject(value)
      return {
        objectId: requireString(args, 'objectId'),
        includeRootMotionInfo:
          args.includeRootMotionInfo !== undefined &&
          requireBoolean(args, 'includeRootMotionInfo'),
      }
    },
    execute: async ({objectId, includeRootMotionInfo}) => {
      const object = resolveAnimationModel(runtime, objectId)
      const result: ListedTrack[] = tracks(object)
      // tracks() parses a fresh copy. Never persist transient analysis.
      if (includeRootMotionInfo) {
        for (const track of result) {
          if (track.kind === 'object') continue
          for (const strip of track.strips) {
            const info = getRootMotionInfo(object, strip)
            if (info) {
              strip.rootMotionInfo = info.footPlacement
                ? {...info, footPlacement: {...info.footPlacement}}
                : {...info}
            }
          }
        }
      }
      return {tracks: result}
    },
  })

  const inspectInput = {
    objectId: {type: 'string', minLength: 1},
    stripId: {type: 'string', minLength: 1},
    timeMs: {
      type: 'number',
      minimum: 0,
      description: '场景时间（毫秒），允许在片段范围外查询',
    },
  }
  registry.register({
    name: 'animationStrips.inspectRootMotion',
    kind: 'query',
    stateDomain: 'project',
    undoable: 'none',
    inputSchema: {
      type: 'object',
      properties: inspectInput,
      required: Object.keys(inspectInput),
      additionalProperties: false,
    },
    outputSchema: rootMotionInspectionSchema,
    errorCodes: [
      'API_DISPOSED',
      'API_NOT_READY',
      'INVALID_ARGUMENT',
      'INVALID_ID_KIND',
      'INVALID_STATE',
      'OBJECT_NOT_FOUND',
      'SCENE_UNAVAILABLE',
    ],
    validate: (value) => {
      const args = requireKnownFields(value, inspectInput)
      const timeMs = requireFiniteNumber(args.timeMs, 'timeMs')
      if (timeMs < 0)
        throw new AgentApiError('INVALID_ARGUMENT', 'timeMs 不能为负数')
      return {
        objectId: requireString(args, 'objectId'),
        stripId: requireString(args, 'stripId'),
        timeMs,
      }
    },
    execute: async ({objectId, stripId, timeMs}) => {
      const object = resolveAnimationModel(runtime, objectId)
      const {strip} = findBoneStrip(object, stripId)
      return inspectRootMotion(object, strip, timeMs)
    },
  })

  type Apply = (
    object: AnimationTracksObject,
  ) => Record<string, string | number> | void
  function registerEdit(
    name: string,
    properties: Record<string, JsonSchema>,
    required: string[],
    prepare: (
      args: Record<string, unknown>,
      objectId: string,
      object: AnimationTracksObject,
    ) => Apply | Promise<Apply>,
    result?: Record<string, JsonSchema>,
    oneOf?: JsonSchema[],
    anyOf?: JsonSchema[],
  ) {
    const inputProperties = {
      objectId: string,
      expectedRevision: number,
      ...properties,
    }
    registry.register({
      name: `animationStrips.${name}`,
      kind: 'mutation',
      stateDomain: 'project',
      undoable: 'single-step',
      completion: 'committed',
      inputSchema: {
        type: 'object',
        properties: inputProperties,
        required: ['objectId', ...required],
        additionalProperties: false,
        ...(oneOf && {oneOf}),
        ...(anyOf && {anyOf}),
      },
      outputSchema: result
        ? {
            type: 'object',
            properties: {revision: number, ...result},
            required: ['revision', ...Object.keys(result)],
          }
        : revisionOutput,
      errorCodes: errors,
      validate: (value) => {
        const args = requireKnownFields(value, inputProperties)
        return {
          args,
          objectId: requireString(args, 'objectId'),
          expectedRevision:
            args.expectedRevision === undefined
              ? undefined
              : requireFiniteNumber(args.expectedRevision, 'expectedRevision'),
        }
      },
      execute: async ({args, objectId, expectedRevision}) => {
        const object = resolveAnimationModel(runtime, objectId)
        if (expectedRevision !== undefined)
          runtime.assertRevision(expectedRevision)
        const apply = await prepare(args, objectId, object)
        if (resolveAnimationModel(runtime, objectId) !== object) {
          throw new AgentApiError('INVALID_STATE', '模型在编辑期间发生了变化')
        }
        if (expectedRevision !== undefined)
          runtime.assertRevision(expectedRevision)
        const result = editTimeline(() => apply(object))
        return {...result, revision: await runtime.nextRevision()}
      },
    })
  }

  registerEdit(
    'packTransform',
    {
      propPath: {
        type: 'array',
        minItems: 1,
        maxItems: 2,
        items: string,
        description:
          '省略时打包全部变换帧，或指定 position、rotation、scale 及可选的轴 x/y/z',
      },
    },
    [],
    (args) => {
      const path = args.propPath
      if (
        path !== undefined &&
        (!Array.isArray(path) ||
          path.length < 1 ||
          path.length > 2 ||
          !transformProperties.includes(path[0]) ||
          (path.length === 2 && !axes.includes(path[1])))
      )
        throw new AgentApiError('INVALID_ARGUMENT', '必须指定变换属性或单轴')
      return (object) => {
        const id = packTransform(object, path)
        if (!id)
          throw new AgentApiError(
            'INVALID_STATE',
            '没有可打包的关键帧，或轴已由其他动画块控制',
          )
        return insertedStrip(object, id)
      }
    },
    {trackId: string, stripId: string, startMs: number, endMs: number},
  )

  registerEdit(
    'unpackTransform',
    {
      stripId: string,
      allowBake: {
        type: 'boolean',
        description: '仅在允许按项目帧率重采样时启用，默认关闭',
      },
    },
    ['stripId'],
    (args) => {
      const id = requireString(args, 'stripId')
      const allowBake =
        args.allowBake !== undefined && requireBoolean(args, 'allowBake')
      return (object) => {
        const {track, strip} = findStrip(object, id)
        if (track.kind !== 'object')
          throw new AgentApiError('INVALID_ARGUMENT', '只能解包物体变换块')
        const bake = needsBake(strip)
        if (bake && !allowBake)
          throw new AgentApiError(
            'INVALID_STATE',
            '此片段需要烘焙，请确认后传入 allowBake',
            {details: {requiresBake: true}},
          )
        if (!unpackTransform(object, strip))
          throw new AgentApiError(
            'INVALID_STATE',
            '无法恢复变换，请检查现有关键帧、其他动画块和采样预算',
          )
        return {mode: bake ? 'bake' : 'restore'}
      }
    },
    {mode: {enum: ['restore', 'bake']}},
  )

  registerEdit(
    'createTrack',
    {kind},
    ['kind'],
    (args) => {
      const trackKind = args.kind
      if (trackKind !== 'bone' && trackKind !== 'object') {
        throw new AgentApiError(
          'INVALID_ARGUMENT',
          'kind 必须为 bone 或 object',
        )
      }
      return (object) => {
        tracks(object)
        return {trackId: addAnimationTrack(object, trackKind)!}
      }
    },
    {trackId: string},
  )

  registerEdit('removeTrack', {trackId: string}, ['trackId'], (args) => {
    const trackId = requireString(args, 'trackId')
    return (object) => {
      findTrack(object, trackId)
      removeAnimationTrack(object, trackId)
    }
  })

  registerEdit(
    'insert',
    {
      trackId: {
        ...string,
        description: '省略时复用同类空闲轨道，无可用轨道时自动创建',
      },
      assetId: string,
      objectChannels: channelSchema,
      rootMotion: rootMotionSchema,
      trackBlend: {
        type: 'object',
        properties: trackBlendFields,
        additionalProperties: false,
        description: '在新的骨骼轨道上插入，与 trackId 互斥',
      },
      stripBlend: {
        type: 'object',
        properties: stripBlendFields,
        additionalProperties: false,
      },
      ...timingProperties,
      sourceInMs: {...number, description: '素材入点（毫秒），默认为 0'},
      sourceOutMs: {
        ...number,
        description:
          '素材出点（毫秒），骨骼动画默认到素材末尾，物体变换必须指定',
      },
    },
    ['startMs'],
    async (args, objectId) => {
      const trackId =
        args.trackId === undefined ? undefined : requireString(args, 'trackId')
      const {sourceInMs = 0, trackBlend, stripBlend} = args
      if (
        trackBlend !== undefined &&
        (trackId !== undefined || !isAnimationTrackBlend(trackBlend))
      )
        throw new AgentApiError(
          'INVALID_ARGUMENT',
          'trackBlend 参数无效或与 trackId 冲突',
        )
      if (stripBlend !== undefined && !isAnimationStripBlend(stripBlend))
        throw new AgentApiError('INVALID_ARGUMENT', 'stripBlend 参数无效')
      if (args.assetId !== undefined) {
        const assetId = requireString(args, 'assetId')
        if (args.objectChannels !== undefined) {
          throw new AgentApiError(
            'INVALID_ARGUMENT',
            'assetId 和 objectChannels 只可传入一项',
          )
        }
        const rootMotion =
          args.rootMotion === undefined
            ? undefined
            : readRootMotion(args.rootMotion)
        const asset = await animationAsset(runtime, assetId)
        const rig = await resolveModelRig(runtime, objectId)
        if (!rig || asset.rig !== rig) {
          throw new AgentApiError(
            'INVALID_ARGUMENT',
            '动画资产与模型骨架不兼容',
          )
        }
        const duration = await durationMs(runtime, asset)
        const {sourceOutMs = duration} = args
        const timing = readTiming({...args, sourceInMs, sourceOutMs}, 1)
        return (object) => {
          assertInsertTrack(object, trackId, 'bone')
          const stripId = insertAnimationStrip(
            object,
            trackId,
            assetId,
            duration,
            {...timing, ...stripBlend},
            rootMotion,
            trackBlend,
          )
          return insertedStrip(object, stripId)
        }
      }
      if (trackBlend !== undefined || stripBlend !== undefined)
        throw new AgentApiError('INVALID_ARGUMENT', '只有骨骼动画条支持混合')
      if (args.rootMotion !== undefined) {
        throw new AgentApiError('INVALID_ARGUMENT', '只有骨骼动画条支持根运动')
      }
      const selected = args.objectChannels
      if (
        !Array.isArray(selected) ||
        !selected.length ||
        selected.some(
          (channel) => !channels.some((allowed) => channel === allowed),
        ) ||
        new Set(selected).size !== selected.length
      ) {
        throw new AgentApiError(
          'INVALID_ARGUMENT',
          'objectChannels 必须包含互不重复的对象通道',
        )
      }
      const timing = readTiming({...args, sourceInMs}, 1)
      return (object) => {
        assertInsertTrack(object, trackId, 'object')
        const stripId = insertObjectAnimationStrip(
          object,
          trackId,
          timing,
          selected,
        )
        return insertedStrip(object, stripId)
      }
    },
    {trackId: string, stripId: string, startMs: number, endMs: number},
    [
      {
        required: ['assetId'],
        not: {
          anyOf: [
            {required: ['objectChannels']},
            {required: ['trackId', 'trackBlend']},
          ],
        },
      },
      {
        required: ['objectChannels', 'sourceOutMs'],
        not: {
          anyOf: ['assetId', 'rootMotion', 'trackBlend', 'stripBlend'].map(
            (field) => ({required: [field]}),
          ),
        },
      },
    ],
  )

  registerEdit(
    'updateTiming',
    {stripId: string, ...timingProperties},
    ['stripId', ...timingRequired],
    async (args, _objectId, object) => {
      const stripId = requireString(args, 'stripId')
      const {strip} = findStrip(object, stripId)
      const timing = readTiming(args, strip.repeat ?? 1)
      const duration = await stripDuration(runtime, strip)
      return (object) => {
        currentStrip(object, strip)
        commitAnimationStripTiming(object, strip, timing, duration)
      }
    },
  )

  registerEdit(
    'setTrackBlend',
    {trackId: string, ...trackBlendFields},
    ['trackId'],
    (args) => {
      const trackId = requireString(args, 'trackId')
      const {
        trackId: _id,
        objectId: _object,
        expectedRevision: _revision,
        ...patch
      } = args
      if (
        !isAnimationTrackBlend(patch) ||
        !Object.values(patch).some((value) => value !== undefined)
      )
        throw new AgentApiError(
          'INVALID_ARGUMENT',
          '请指定有效的骨骼轨道混合参数',
        )
      return (object) => {
        assertInsertTrack(object, trackId, 'bone')
        commitAnimationTrackBlend(object, trackId, patch)
      }
    },
    undefined,
    undefined,
    Object.keys(trackBlendFields).map((field) => ({required: [field]})),
  )
  registerEdit(
    'setStripBlend',
    {stripId: string, ...stripBlendFields},
    ['stripId'],
    (args) => {
      const stripId = requireString(args, 'stripId')
      const {
        stripId: _id,
        objectId: _object,
        expectedRevision: _revision,
        ...patch
      } = args
      if (
        !isAnimationStripBlend(patch) ||
        !Object.values(patch).some((value) => value !== undefined)
      )
        throw new AgentApiError(
          'INVALID_ARGUMENT',
          '请指定有效的骨骼动画条混合参数',
        )
      return (object) => {
        const {strip} = findBoneStrip(object, stripId)
        commitAnimationStripBlend(object, strip, patch)
      }
    },
    undefined,
    undefined,
    Object.keys(stripBlendFields).map((field) => ({required: [field]})),
  )

  registerEdit(
    'setRootMotion',
    {stripId: string, rootMotion: rootMotionSchema},
    ['stripId', 'rootMotion'],
    (args) => {
      const stripId = requireString(args, 'stripId')
      const rootMotion = readRootMotion(args.rootMotion)
      return (object) => {
        const {strip} = findBoneStrip(object, stripId)
        commitAnimationStripRootMotion(object, strip, rootMotion)
      }
    },
  )

  registerEdit(
    'moveToTrack',
    {stripId: string, trackId: string, startMs: {type: 'number', minimum: 0}},
    ['stripId', 'trackId'],
    async (args, _objectId, object) => {
      const stripId = requireString(args, 'stripId')
      const trackId = requireString(args, 'trackId')
      const startMs =
        args.startMs === undefined
          ? undefined
          : requireFiniteNumber(args.startMs, 'startMs')
      if (startMs !== undefined && startMs < 0)
        throw new AgentApiError('INVALID_ARGUMENT', 'startMs 不得为负数')
      const {strip} = findStrip(object, stripId)
      const duration = await stripDuration(runtime, strip)
      return (object) => {
        const found = currentStrip(object, strip)
        const target = findTrack(object, trackId)
        if ((found.track.kind ?? 'bone') !== (target.kind ?? 'bone')) {
          throw new AgentApiError(
            'INVALID_ARGUMENT',
            '目标轨道必须与源轨道类型一致',
          )
        }
        moveAnimationStripToTrack(object, strip, trackId, duration, startMs)
      }
    },
  )

  registerEdit('remove', {stripId: string}, ['stripId'], (args) => {
    const stripId = requireString(args, 'stripId')
    return (object) => {
      findStrip(object, stripId)
      removeAnimationStrip(object, stripId)
    }
  })
}
