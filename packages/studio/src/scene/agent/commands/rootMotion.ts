import {isRootMotionSettings, rootMotionOptions} from '../../rootMotion/types'
import type {RootMotionSettings} from '../../rootMotion/types'
import {AgentApiError} from '../errors'
import type {JsonSchema} from '../types'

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
  },
}

export function readRootMotion(value: unknown): RootMotionSettings {
  if (!isRootMotionSettings(value)) {
    throw new AgentApiError(
      'INVALID_ARGUMENT',
      'rootMotion 必须包含有效的 mode 和根运动参数',
    )
  }
  return {...value}
}
