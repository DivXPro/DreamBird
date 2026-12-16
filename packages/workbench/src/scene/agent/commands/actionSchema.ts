import type {JsonSchema} from '../types'
import {requireKnownFields, requireString} from '../validation'
import {AgentApiError} from '../errors'
import type {ActionEditorChannelRef} from '../../actionEditor/keys'
import {
  ACTION_EDITOR_COMPONENTS,
  isActionEditorComponent,
  validComponentCurve,
  isQuaternion,
  isXYZ,
  copyQuaternion,
  copyXYZ,
} from '../../actionEditor/keys'

const string = {type: 'string', minLength: 1}
const number = {type: 'number'}
const time = {
  type: 'number',
  minimum: 0,
  description: '源动作局部时间（毫秒），上限为 durationMs，所有循环共用',
}
const curve = {
  interpolation: {enum: ['linear', 'hold', 'bezier']},
  handles: {
    type: 'array',
    items: number,
    minItems: 4,
    maxItems: 4,
    description:
      '贝塞尔控制点 [x1,y1,x2,y2]，x1 和 x2 在 0 至 1 之间，y1 和 y2 为有限数值',
  },
}
const xyz = {x: number, y: number, z: number}
const quaternion = {...xyz, w: number}
function shape(
  properties: Record<string, JsonSchema>,
  required = Object.keys(properties),
): JsonSchema {
  return {type: 'object', properties, required, additionalProperties: false}
}
const component = {enum: ACTION_EDITOR_COMPONENTS}
const componentCurve = {
  oneOf: [
    shape({interpolation: {enum: ['hold', 'linear']}}),
    shape({
      interpolation: {enum: ['bezier']},
      handles: {
        ...curve.handles,
        description:
          '分量曲线 [x1,dy1,x2,dy2]，x 在 0 至 1 之间，dy 分别相对起点和终点的值',
      },
    }),
  ],
}
const componentCurves = shape(
  Object.fromEntries(
    ACTION_EDITOR_COMPONENTS.map((axis) => [axis, componentCurve]),
  ),
  [],
)
const bone = {
  position: shape(xyz),
  quaternion: shape(quaternion),
  scale: shape(xyz),
}
const boneRef = {kind: {enum: ['bone']}, boneName: string}
const objectRef = {kind: {enum: ['position', 'quaternion', 'scale']}}
const channel = {oneOf: [shape(objectRef), shape(boneRef)]}
const value = {oneOf: [shape(xyz), shape(quaternion), shape(bone)]}
const target = {objectId: string, stripId: string}
const identity = {stripId: string, actionId: {oneOf: [string, {type: 'null'}]}}
const assignments = [
  {channel: {kind: {enum: ['position', 'scale']}}, value: shape(xyz)},
  {channel: {kind: {enum: ['quaternion']}}, value: shape(quaternion)},
  {channel: boneRef, value: shape(bone)},
]
export const getInput: JsonSchema = {
  ...shape({...target, channel, timeMs: time}, Object.keys(target)),
  not: {required: ['timeMs'], not: {required: ['channel']}},
}
export const getOutput = shape(
  {
    ...identity,
    durationMs: number,
    sourceInMs: number,
    sourceOutMs: number,
    referenceCount: {type: 'integer'},
    canApplyToAll: {type: 'boolean'},
    availableChannels: {type: 'array', items: channel},
    channels: {
      type: 'array',
      description: '省略 channel 时仅列出已编辑通道，指定骨骼时包含源关键帧',
      items: {
        oneOf: assignments.map(({channel, value}) =>
          shape({
            ...channel,
            keys: {
              type: 'array',
              items: shape({timeMs: time, value, ...curve, componentCurves}, [
                'timeMs',
                'value',
              ]),
            },
          }),
        ),
      },
    },
    sample: value,
  },
  [
    ...Object.keys(identity),
    'durationMs',
    'sourceInMs',
    'sourceOutMs',
    'referenceCount',
    'canApplyToAll',
    'availableChannels',
    'channels',
  ],
)
export const editOutput = shape({...identity, revision: number})
const writeFields = {
  ...target,
  scope: {
    enum: ['strip', 'all'],
    description: '默认 strip，仅编辑当前片段。all 更新引用同一动作的全部片段',
  },
  expectedRevision: number,
}
const key = {channel, timeMs: time}
const editFields = {...writeFields, ...key}
const required = [...Object.keys(target), 'channel', 'timeMs']
function batch(extra: Record<string, JsonSchema>) {
  return shape(
    {
      ...writeFields,
      keys: {type: 'array', minItems: 1, uniqueItems: true, items: shape(key)},
      snapToFrame: {
        type: 'boolean',
        description: '按项目帧率吸附，默认为 false',
      },
      ...extra,
    },
    [...Object.keys(target), 'keys', ...Object.keys(extra)],
  )
}
export const edits = {
  setKeyframe: {
    ...shape(
      {...editFields, channel: {type: 'object'}, value: {type: 'object'}},
      [...required, 'value'],
    ),
    oneOf: assignments.map(({channel, value}) => ({
      properties: {channel: shape(channel), value},
    })),
  },
  moveKeyframe: shape({...editFields, toTimeMs: time}, [
    ...required,
    'toTimeMs',
  ]),
  duplicateKeyframe: shape({...editFields, toTimeMs: time}, [
    ...required,
    'toTimeMs',
  ]),
  setInterpolation: {
    ...shape({...editFields, ...curve}, [...required, 'interpolation']),
    anyOf: [
      {not: {required: ['handles']}},
      {properties: {interpolation: {enum: ['bezier']}}},
    ],
  },
  deleteKeyframe: shape(editFields, required),
  moveKeyframes: batch({deltaMs: number}),
  duplicateKeyframes: batch({deltaMs: number}),
  scaleKeyframes: batch({
    factor: {type: 'number', exclusiveMinimum: 0},
    pivotMs: time,
  }),
  copyKeyframes: {
    ...batch({toTimeMs: time}),
    description: '复制并粘贴到同一动作，最早的所选关键帧对齐 toTimeMs',
  },
  deleteKeyframes: batch({}),
  setKeyComponent: shape(
    {...editFields, component, value: number, toTimeMs: time},
    [...required, 'component', 'value'],
  ),
  setComponentCurve: shape(
    {
      ...editFields,
      component,
      curve: {
        oneOf: [componentCurve, {type: 'null'}],
        description: '设置到下一个关键帧的分量曲线，null 恢复通道插值',
      },
    },
    [...required, 'component', 'curve'],
  ),
}
export function readChannel(input: unknown): ActionEditorChannelRef {
  const args = requireKnownFields(input, boneRef)
  const {kind} = args
  if (kind === 'bone') return {kind, boneName: requireString(args, 'boneName')}
  requireKnownFields(args, objectRef)
  if (kind === 'position' || kind === 'scale' || kind === 'quaternion')
    return {kind}
  throw new AgentApiError('INVALID_ARGUMENT', '动作通道无效')
}
export function readComponent(channel: ActionEditorChannelRef, input: unknown) {
  if (
    !isActionEditorComponent(input) ||
    (channel.kind !== 'bone' && !input.startsWith(channel.kind + '.'))
  )
    throw new AgentApiError('INVALID_ARGUMENT', '动作通道不包含指定分量')
  return input
}
export function readComponentCurve(input: unknown) {
  if (input === null) return null
  requireKnownFields(input, curve)
  if (!validComponentCurve(input))
    throw new AgentApiError('INVALID_ARGUMENT', '分量曲线或控制点无效')
  return input
}
function readXYZ(input: unknown) {
  const vector = requireKnownFields(input, xyz)
  if (!isXYZ(vector))
    throw new AgentApiError(
      'INVALID_ARGUMENT',
      '位置和缩放须包含有限数值 x、y、z',
    )
  return copyXYZ(vector)
}
function readQuaternion(input: unknown) {
  const vector = requireKnownFields(input, quaternion)
  if (!isQuaternion(vector))
    throw new AgentApiError(
      'INVALID_ARGUMENT',
      '四元数须包含有限数值 x、y、z、w，且长度大于零',
    )
  return copyQuaternion(vector)
}
export function readValue(channel: ActionEditorChannelRef, input: unknown) {
  if (channel.kind === 'quaternion') return readQuaternion(input)
  if (channel.kind !== 'bone') return readXYZ(input)
  const transform = requireKnownFields(input, bone)
  return {
    position: readXYZ(transform.position),
    quaternion: readQuaternion(transform.quaternion),
    scale: readXYZ(transform.scale),
  }
}
