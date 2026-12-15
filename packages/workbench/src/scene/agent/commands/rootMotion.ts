import {
  footPlacementOptions,
  footPlacementRanges,
  isRootMotionSettings,
  rootMotionOptions,
} from '../../rootMotion/types'
import {controlSources, diagnosticCodes} from '../../rootMotion/inspection'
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
    lockSpace: {
      type: 'string',
      enum: footPlacementOptions.lockSpace,
      description:
        '场景锁脚时生效。world 固定在世界坐标（默认），surface 跟随落脚时命中的移动平台。',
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

const string = {type: 'string'}
const number = {type: 'number'}
export const rootMotionInfoSchema: JsonSchema = {
  type: 'object',
  required: ['boneName', 'distance', 'speed', 'kind'],
  properties: {
    boneName: string,
    distance: number,
    speed: number,
    kind: string,
    footPlacement: {
      type: 'object',
      required: ['leftContacts', 'rightContacts'],
      properties: {
        leftContacts: {type: 'integer', minimum: 0},
        rightContacts: {type: 'integer', minimum: 0},
      },
    },
  },
}

const sources = {type: 'array', items: {type: 'string', enum: controlSources}}
const diagnosticProperties = {
  code: {type: 'string', enum: diagnosticCodes},
  severity: {type: 'string', enum: ['info', 'warning', 'error']},
  objectId: string,
  stripId: string,
  startMs: number,
  endMs: number,
  action: {
    type: 'string',
    enum: [
      'wait',
      'checkAsset',
      'chooseRoot',
      'useManual',
      'bindPath',
      'matchDistance',
      'useAuto',
      'checkRig',
      'checkGround',
    ],
  },
  params: {type: 'object', properties: {name: string}, required: ['name']},
}
const inspectionProperties = {
  objectId: string,
  stripId: string,
  timeMs: number,
  active: {type: 'boolean', description: '指定时刻是否在该片段内'},
  status: {type: 'string', enum: ['ready', 'loading', 'unavailable']},
  settings: {
    ...rootMotionSchema,
    description: '已保存的设置，旧片段缺省时返回 original',
  },
  boneNames: {type: 'array', items: string},
  hasPath: {type: 'boolean'},
  pathInfluence: number,
  controls: {
    type: 'object',
    description: '各位置轴与朝向的实际控制来源，允许多个来源共同生效',
    properties: {x: sources, y: sources, z: sources, yaw: sources},
    required: ['x', 'y', 'z', 'yaw'],
  },
  synchronization: {
    type: 'string',
    enum: rootMotionOptions.synchronization,
    description: '实际生效的同步方式',
  },
  diagnostics: {
    type: 'array',
    items: {
      type: 'object',
      properties: diagnosticProperties,
      required: Object.keys(diagnosticProperties),
    },
  },
}
export const rootMotionDiagnosticsSchema: JsonSchema =
  inspectionProperties.diagnostics
export const rootMotionInspectionSchema: JsonSchema = {
  type: 'object',
  properties: {...inspectionProperties, analysis: rootMotionInfoSchema},
  required: Object.keys(inspectionProperties),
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
