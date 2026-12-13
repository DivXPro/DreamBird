import {timelineControls} from '@dreamerbird/studio/camera-studio'
import {privateAPI} from '@dreamerbird/core/camera-studio'
import type {ISequence} from '@dreamerbird/core'
import {val} from '@dreamerbird/dataverse'
import {AgentApiError} from '../errors'
import type {AgentCommandRegistry} from '../registry'
import type {AgentRuntime} from '../runtime'
import {setSequenceLength} from '../sequenceLength'
import type {JsonSchema} from '../types'
import {
  requireBoolean,
  requireFiniteNumber,
  requireKnownFields,
  requireObject,
} from '../validation'

export type SequenceState = {
  playing: boolean
  position: number
  length: number
  fps: number
  currentFrame: number
  totalFrames: number
}

/** 播放门面(Task 15 由同名命令转发实现) */
export type SequenceApi = {
  getView(): Promise<TimelineState>
  setView(args: TimelinePatch): Promise<TimelineState>
  frameView(args: {target: FrameTarget}): Promise<TimelineState>
  getState(): Promise<SequenceState>
  play(): Promise<SequenceState>
  pause(): Promise<SequenceState>
  seekFrame(args: {frame: number}): Promise<SequenceState>
  seek(args: {position: number; snap?: boolean}): Promise<SequenceState>
  setLength(args: {
    length: number
    expectedRevision?: number
  }): Promise<{revision: number}>
}

type TimelineState = ReturnType<ReturnType<typeof timelineControls>['get']>
type TimelinePatch = Partial<
  Pick<TimelineState, 'mode' | 'showMarkers' | 'onlySelected' | 'useTimecode'>
>
type FrameTarget = 'all' | 'scene' | 'playhead'
const viewProperties = {
  mode: {
    type: 'string',
    enum: ['timeline', 'keyframes', 'curves'],
    description: '曲线模式需要已展开的时间轴和数值轨道',
  },
  showMarkers: {type: 'boolean', description: '显示时间轴标记'},
  onlySelected: {type: 'boolean', description: '仅显示选中对象'},
  useTimecode: {type: 'boolean', description: '显示时间码，关闭时显示帧号'},
}
const viewOutput: JsonSchema = {
  type: 'object',
  properties: {
    ...viewProperties,
    expanded: {type: 'boolean', description: '标准时间轴已展开'},
    start: {type: 'number', description: '视图起点，秒'},
    end: {type: 'number', description: '视图终点，秒'},
  },
  required: [...Object.keys(viewProperties), 'expanded'],
}
const framePropertiesByTarget = {
  target: {
    type: 'string',
    enum: ['all', 'scene', 'playhead'],
    description: '显示所有可见关键帧、完整序列或居中播放头',
  },
}

const emptyInput: JsonSchema = {type: 'object', additionalProperties: false}

const frameProperties = {
  frame: {
    type: 'integer',
    minimum: 0,
    description: '非负帧号，从 0 开始，超过时长时停在序列终点',
  },
}

const sequenceStateOutput: JsonSchema = {
  type: 'object',
  properties: {
    playing: {type: 'boolean'},
    position: {type: 'number'},
    length: {type: 'number'},
    fps: {type: 'number', description: '时间轴每秒帧数'},
    currentFrame: {type: 'integer', description: '播放头最接近的帧，起点为 0'},
    totalFrames: {type: 'integer', description: '序列时长乘以帧率，取最近整数'},
  },
  required: [
    'playing',
    'position',
    'length',
    'fps',
    'currentFrame',
    'totalFrames',
  ],
}

const revisionOutput: JsonSchema = {
  type: 'object',
  properties: {revision: {type: 'number'}},
  required: ['revision'],
}

/** 无参命令的运行时校验:允许省略参数或空对象 */
function noArgs(value: unknown): Record<string, unknown> {
  if (value === undefined || value === null) return {}
  return requireObject(value)
}

/** 从 sequence.pointer 读实时状态,不做缓存 */
function readSequenceState(sequence: ISequence): SequenceState {
  const fps = privateAPI(sequence).subUnitsPerUnit
  const position = val(sequence.pointer.position)
  const length = val(sequence.pointer.length)
  return {
    playing: val(sequence.pointer.playing),
    position,
    length,
    fps,
    currentFrame: Math.round(position * fps),
    totalFrames: Math.round(length * fps),
  }
}

type SeekArgs = {position: number; snap: boolean}

const seekInput: JsonSchema = {
  type: 'object',
  properties: {
    position: {type: 'number', description: '目标位置(秒)'},
    snap: {
      type: 'boolean',
      description: '先按序列网格吸附再写入,默认 false',
    },
  },
  required: ['position'],
  additionalProperties: false,
}

function validateSeek(value: unknown): SeekArgs {
  const args = requireObject(value)
  const position = requireFiniteNumber(args.position, 'position')
  const rawSnap = args.snap
  if (rawSnap !== undefined && typeof rawSnap !== 'boolean') {
    throw new AgentApiError('INVALID_ARGUMENT', 'snap 必须是布尔值')
  }
  return {position, snap: rawSnap === true}
}

type SetLengthArgs = {length: number; expectedRevision?: number}

const setLengthInput: JsonSchema = {
  type: 'object',
  properties: {
    length: {type: 'number', description: '新的序列时长(秒),必须大于 0'},
    expectedRevision: {
      type: 'number',
      description: '乐观并发:读取场景时的 revision',
    },
  },
  required: ['length'],
  additionalProperties: false,
}

function validateSetLength(value: unknown): SetLengthArgs {
  const args = requireObject(value)
  const length = requireFiniteNumber(args.length, 'length')
  if (length <= 0) {
    throw new AgentApiError('INVALID_ARGUMENT', 'length 必须大于 0')
  }
  let expectedRevision: number | undefined
  if (args.expectedRevision !== undefined) {
    expectedRevision = requireFiniteNumber(
      args.expectedRevision,
      'expectedRevision',
    )
  }
  return {length, expectedRevision}
}

export function registerSequenceCommands(
  registry: AgentCommandRegistry,
  runtime: AgentRuntime,
): void {
  const controls = () => timelineControls(privateAPI(runtime.sheet))
  registry.register<Record<string, unknown>, TimelineState>({
    name: 'sequence.getView',
    kind: 'query',
    stateDomain: 'session',
    undoable: 'none',
    inputSchema: emptyInput,
    outputSchema: viewOutput,
    errorCodes: ['API_DISPOSED', 'INVALID_ARGUMENT'],
    validate: noArgs,
    execute: async () => {
      runtime.assertActive()
      return controls().get()
    },
  })
  registry.register<TimelinePatch, TimelineState>({
    name: 'sequence.setView',
    kind: 'mutation',
    stateDomain: 'session',
    undoable: 'none',
    inputSchema: {
      type: 'object',
      properties: viewProperties,
      additionalProperties: false,
    },
    outputSchema: viewOutput,
    errorCodes: ['API_DISPOSED', 'INVALID_ARGUMENT', 'INVALID_STATE'],
    validate: (input) => {
      const args = requireKnownFields(input, viewProperties)
      const patch: TimelinePatch = {}
      if (args.mode !== undefined) {
        if (
          args.mode !== 'timeline' &&
          args.mode !== 'keyframes' &&
          args.mode !== 'curves'
        )
          throw new AgentApiError('INVALID_ARGUMENT', '未知时间轴模式')
        patch.mode = args.mode
      }
      for (const key of [
        'onlySelected',
        'showMarkers',
        'useTimecode',
      ] as const) {
        if (args[key] !== undefined) patch[key] = requireBoolean(args, key)
      }
      if (!Object.keys(patch).length)
        throw new AgentApiError(
          'INVALID_ARGUMENT',
          '至少指定一个时间轴视图选项',
        )
      return patch
    },
    execute: async ({mode, ...flags}) => {
      runtime.assertActive()
      const view = controls()
      if (mode && !view.setMode(mode))
        throw new AgentApiError(
          'INVALID_STATE',
          '曲线模式需要展开时间轴并显示数值轨道',
        )
      if (Object.keys(flags).length) view.setFlags(flags)
      return view.get()
    },
  })
  registry.register<{target: FrameTarget}, TimelineState>({
    name: 'sequence.frameView',
    kind: 'mutation',
    stateDomain: 'session',
    undoable: 'none',
    inputSchema: {
      type: 'object',
      properties: framePropertiesByTarget,
      required: ['target'],
      additionalProperties: false,
    },
    outputSchema: viewOutput,
    errorCodes: ['API_DISPOSED', 'INVALID_ARGUMENT', 'INVALID_STATE'],
    validate: (input) => {
      const {target} = requireKnownFields(input, framePropertiesByTarget)
      if (target !== 'all' && target !== 'scene' && target !== 'playhead')
        throw new AgentApiError('INVALID_ARGUMENT', '未知时间轴取景范围')
      return {target}
    },
    execute: async ({target}) => {
      runtime.assertActive()
      const view = controls()
      if (!view.frame(target))
        throw new AgentApiError(
          'INVALID_STATE',
          '需要展开时间轴，显示全部关键帧还需要可见的关键帧',
        )
      return view.get()
    },
  })

  registry.register<Record<string, unknown>, SequenceState>({
    name: 'sequence.getState',
    kind: 'query',
    stateDomain: 'session',
    undoable: 'none',
    inputSchema: emptyInput,
    outputSchema: sequenceStateOutput,
    errorCodes: ['API_DISPOSED', 'INVALID_ARGUMENT'],
    validate: noArgs,
    execute: async () => {
      runtime.assertActive()
      return readSequenceState(runtime.sheet.sequence)
    },
  })

  registry.register<Record<string, unknown>, SequenceState>({
    name: 'sequence.play',
    kind: 'mutation',
    stateDomain: 'session',
    undoable: 'none',
    inputSchema: emptyInput,
    outputSchema: sequenceStateOutput,
    errorCodes: ['API_DISPOSED'],
    validate: noArgs,
    execute: async () => {
      runtime.assertActive()
      // core 要求 project.ready 之后才能播放,等待完成后再调用
      await runtime.project.ready
      runtime.assertActive()
      // 等待 sequence.play() 的返回(播放播完或被中断才 resolve)
      await runtime.sheet.sequence.play()
      return readSequenceState(runtime.sheet.sequence)
    },
  })

  registry.register<Record<string, unknown>, SequenceState>({
    name: 'sequence.pause',
    kind: 'mutation',
    stateDomain: 'session',
    undoable: 'none',
    inputSchema: emptyInput,
    outputSchema: sequenceStateOutput,
    errorCodes: ['API_DISPOSED'],
    validate: noArgs,
    execute: async () => {
      runtime.assertActive()
      runtime.sheet.sequence.pause()
      return readSequenceState(runtime.sheet.sequence)
    },
  })

  registry.register<SeekArgs, SequenceState>({
    name: 'sequence.seek',
    kind: 'mutation',
    stateDomain: 'session',
    undoable: 'none',
    inputSchema: seekInput,
    outputSchema: sequenceStateOutput,
    errorCodes: ['API_DISPOSED', 'INVALID_ARGUMENT'],
    validate: validateSeek,
    execute: async (args) => {
      runtime.assertActive()
      const sequence = runtime.sheet.sequence
      // core 语义:写 position 前会先 pause、负数/超长会 clamp;
      // 这里只负责可选吸附并写入,返回读回的实际 position
      sequence.position = args.snap
        ? sequence.closestGridPosition(args.position)
        : args.position
      return readSequenceState(sequence)
    },
  })

  registry.register<number, SequenceState>({
    name: 'sequence.seekFrame',
    kind: 'mutation',
    stateDomain: 'session',
    undoable: 'none',
    inputSchema: {
      type: 'object',
      properties: frameProperties,
      required: ['frame'],
      additionalProperties: false,
    },
    outputSchema: sequenceStateOutput,
    errorCodes: ['API_DISPOSED', 'INVALID_ARGUMENT'],
    validate: (value) => {
      const frame = requireFiniteNumber(
        requireKnownFields(value, frameProperties).frame,
        'frame',
      )
      if (!Number.isSafeInteger(frame) || frame < 0)
        throw new AgentApiError('INVALID_ARGUMENT', 'frame 必须为非负安全整数')
      return frame
    },
    execute: async (frame) => {
      runtime.assertActive()
      const sequence = runtime.sheet.sequence
      const fps = privateAPI(sequence).subUnitsPerUnit
      sequence.position = Math.min(
        val(sequence.pointer.length),
        (frame * 1000) / fps / 1000,
      )
      return readSequenceState(sequence)
    },
  })

  registry.register<SetLengthArgs, {revision: number}>({
    name: 'sequence.setLength',
    kind: 'mutation',
    stateDomain: 'project',
    undoable: 'single-step',
    completion: 'committed',
    inputSchema: setLengthInput,
    outputSchema: revisionOutput,
    errorCodes: [
      'API_DISPOSED',
      'INVALID_ARGUMENT',
      'REVISION_CONFLICT',
      'SCENE_UNAVAILABLE',
    ],
    validate: validateSetLength,
    execute: async (args) => {
      runtime.assertActive()
      // 乐观并发先于事务;length 的 >0/有限校验已在 validate 完成
      if (args.expectedRevision !== undefined) {
        runtime.assertRevision(args.expectedRevision)
      }
      setSequenceLength(runtime.sheet, args.length)
      // historic 通知 tick 调度:等一个 tick,返回反映本次写入的 revision
      return {revision: await runtime.nextRevision()}
    },
  })
}
