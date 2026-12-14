import {
  footPlacementOptions,
  footPlacementRanges,
  isRootMotionSettings,
  rootMotionOptions,
} from '../../rootMotion/types'
import type {RootMotionSettings} from '../../rootMotion/types'
import {AgentApiError} from '../errors'
import type {JsonSchema} from '../types'

const footPlacementSchema: JsonSchema = {
  type: 'object',
  description:
    '默认关闭。ground 调整接触时的脚底高度和朝向，lock 还会锁定水平位置。original 模式仅支持 off。',
  required: ['mode'],
  additionalProperties: false,
  properties: {
    mode: {type: 'string', enum: footPlacementOptions.mode},
    surface: {
      type: 'string',
      enum: footPlacementOptions.surface,
      description: '默认 plane，也可使用场景表面 scene',
    },
    groundHeight: {
      type: 'number',
      ...footPlacementRanges.groundHeight,
      description: '地面高度，单位米，默认 0',
    },
    strength: {
      type: 'number',
      ...footPlacementRanges.strength,
      description: '贴地强度，默认 1',
    },
    maxPelvisOffset: {
      type: 'number',
      ...footPlacementRanges.maxPelvisOffset,
      description: '骨盆最大偏移，单位米，默认 0.15',
    },
    blendMs: {
      type: 'number',
      ...footPlacementRanges.blendMs,
      description: '接触过渡时长，单位毫秒，默认 60',
    },
  },
}

export const rootMotionSchema: JsonSchema = {
  type: 'object',
  description: '骨骼动画根运动。新动画默认 auto，无设置的旧动画保留原始运动。',
  required: ['mode'],
  additionalProperties: false,
  properties: {
    mode: {type: 'string', enum: rootMotionOptions.mode},
    rootBone: {type: 'string', minLength: 1, maxLength: 512, pattern: '\\S'},
    horizontal: {type: 'string', enum: rootMotionOptions.horizontal},
    vertical: {type: 'string', enum: rootMotionOptions.vertical},
    rotation: {type: 'string', enum: rootMotionOptions.rotation},
    synchronization: {type: 'string', enum: rootMotionOptions.synchronization},
    footPlacement: footPlacementSchema,
  },
  not: {
    required: ['mode', 'footPlacement'],
    properties: {
      mode: {enum: ['original']},
      footPlacement: {properties: {mode: {enum: ['ground', 'lock']}}},
    },
  },
}

export function readRootMotion(value: unknown): RootMotionSettings {
  if (!isRootMotionSettings(value)) {
    throw new AgentApiError(
      'INVALID_ARGUMENT',
      'rootMotion 必须包含有效的 mode 和根运动参数',
    )
  }
  return value.footPlacement
    ? {...value, footPlacement: {...value.footPlacement}}
    : {...value}
}
