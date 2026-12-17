/**
 * exports.*(Previs Capture,2026-11-14):
 *
 *  - exports.captureFrame:在隔离场景以显式相机和时间捕获 PNG;
 *  - exports.*CaptureTask:运行时临时相机的创建、更新、orbit/pan/dolly 与释放;
 *  - exports.captureStill:通过交互式场景控制器捕获 PNG;
 *  - exports.startVideo:指定相机/range/fps/尺寸的确定性 MP4。
 *
 * 导出命令做同步前置校验并返回可取消的 jobId。Blob 仅在 JS 任务结果里,
 * HTTP 桥接适配为 FileDescriptor。
 */
import {rootMotionDiagnosticsSchema} from './rootMotion'
import {val} from '@dreamerbird/core'
import {AgentApiError} from '../errors'
import {parseSceneObjectId} from '../objectIds'
import type {AgentCommandRegistry} from '../registry'
import type {AgentRuntime} from '../runtime'
import {getSceneExportController} from '../runtime/exportRuntime'
import {
  captureFrame,
  createCaptureTask,
  dollyCaptureTask,
  orbitCaptureTask,
  panCaptureTask,
  releaseCaptureTask,
  updateCaptureTask,
} from '../runtime/frameCaptureRuntime'
import type {
  StillExportResult,
  VideoExportResult,
} from '../runtime/exportRuntime'
import type {JsonSchema} from '../types'
import {
  validateCaptureFrameArgs,
  validateCreateCaptureTaskArgs,
  validateDollyCaptureTaskArgs,
  validateOrbitCaptureTaskArgs,
  validatePanCaptureTaskArgs,
  validateReleaseCaptureTaskArgs,
  validateStillExportArgs,
  validateUpdateCaptureTaskArgs,
  validateVideoExportArgs,
  type CaptureFrameArgs,
  type CreateCaptureTaskArgs,
  type DollyCaptureTaskArgs,
  type OrbitCaptureTaskArgs,
  type PanCaptureTaskArgs,
  type ReleaseCaptureTaskArgs,
  type StillExportArgs,
  type UpdateCaptureTaskArgs,
  type VideoExportArgs,
} from '../../videoExport/previsTypes'

/** Previs Capture 导出命令门面:静帧 PNG 与确定性视频 MP4 */
export type ExportsApi = {
  captureFrame(args: CaptureFrameArgs): Promise<{jobId: string}>
  createCaptureTask(args: CreateCaptureTaskArgs): Promise<{taskId: string}>
  updateCaptureTask(args: UpdateCaptureTaskArgs): Promise<void>
  orbitCaptureTask(args: OrbitCaptureTaskArgs): Promise<void>
  panCaptureTask(args: PanCaptureTaskArgs): Promise<void>
  dollyCaptureTask(args: DollyCaptureTaskArgs): Promise<void>
  releaseCaptureTask(args: ReleaseCaptureTaskArgs): Promise<{released: true}>
  captureStill(args?: StillExportArgs): Promise<{jobId: string}>
  startVideo(args?: VideoExportArgs): Promise<{jobId: string}>
}

const outputSchemaPart: JsonSchema = {
  type: 'object',
  properties: {
    width: {type: 'number'},
    height: {type: 'number'},
  },
  required: ['width', 'height'],
  additionalProperties: false,
}

const cameraIdProperty: JsonSchema = {
  type: 'string',
  description: '相机对象 ID(camera:<key>);缺省 = 当前活动相机',
}

const renderProperties: Record<string, JsonSchema> = {
  renderMode: {
    type: 'string',
    enum: ['styled', 'clay'],
    description: 'styled 保持工程材质;clay 使用临时白模材质覆盖',
  },
  output: {...outputSchemaPart, description: '精确输出像素尺寸'},
  aspectRatio: {
    type: 'string',
    enum: ['16:9', '9:16', '1:1', '4:3', '3:4'],
    description: 'output 未提供时的便捷画幅',
  },
  clayColor: {
    type: 'string',
    description: '白模颜色,缺省 #D8D8D8',
  },
  background: {
    type: 'string',
    enum: ['scene', 'neutral', 'transparent'],
    description: 'transparent 仅 PNG 静帧支持',
  },
}

const captureStillInput: JsonSchema = {
  type: 'object',
  properties: {
    ...renderProperties,
    cameraId: cameraIdProperty,
    timeMs: {
      type: 'number',
      description: '毫秒;缺省当前播放头,自动 clamp 到 sequence 范围',
    },
  },
  additionalProperties: false,
}

const startVideoInput: JsonSchema = {
  type: 'object',
  properties: {
    ...renderProperties,
    cameraId: cameraIdProperty,
    range: {
      type: 'object',
      properties: {
        startMs: {type: 'number'},
        endMs: {type: 'number'},
      },
      required: ['startMs', 'endMs'],
      additionalProperties: false,
    },
    fps: {type: 'number', description: '1..60,缺省 30'},
  },
  additionalProperties: false,
}

const taskIdProperty: JsonSchema = {
  type: 'string',
  description: 'exports.createCaptureTask 返回的临时相机 taskId',
}

const taskIdSchema: JsonSchema = {
  type: 'object',
  properties: {taskId: taskIdProperty},
  required: ['taskId'],
  additionalProperties: false,
}

const captureFrameInput: JsonSchema = {
  type: 'object',
  properties: {
    quality: {
      type: 'string',
      enum: ['draft', 'standard', 'high'],
      description:
        'Only for observe. Dynamic sheet with 256, 512 (default) or 768 px tiles. Overrides output and aspectRatio.',
    },
    ...renderProperties,
    camera: {
      type: 'object',
      description:
        'Camera key, taskId or observe (scene, structure, floorplan, interior, elevations, object model:ID, focus model:ID, angle AZ EL model:ID)',
      oneOf: [
        {
          type: 'object',
          properties: {key: {type: 'string'}},
          required: ['key'],
          additionalProperties: false,
        },
        taskIdSchema,
        {
          type: 'object',
          properties: {observe: {type: 'string'}},
          required: ['observe'],
          additionalProperties: false,
        },
      ],
    },
    timeMs: {type: 'number', description: 'sequence 内的显式时间 (毫秒)'},
  },
  required: ['camera', 'timeMs'],
  additionalProperties: false,
}

const worldVector: JsonSchema = {
  type: 'object',
  properties: {x: {type: 'number'}, y: {type: 'number'}, z: {type: 'number'}},
  required: ['x', 'y', 'z'],
  additionalProperties: false,
}

const captureCameraProperties: Record<string, JsonSchema> = {
  position: worldVector,
  target: worldVector,
  fov: {type: 'number', description: '垂直视场角 (度), 缺省 50'},
  near: {type: 'number', description: '近裁剪面, 缺省 0.1'},
  far: {type: 'number', description: '远裁剪面, 缺省 2000'},
}

const createCaptureTaskInput: JsonSchema = {
  type: 'object',
  properties: {
    camera: {
      type: 'object',
      properties: captureCameraProperties,
      required: ['position', 'target'],
      additionalProperties: false,
    },
  },
  required: ['camera'],
  additionalProperties: false,
}

const updateCaptureTaskInput: JsonSchema = {
  type: 'object',
  properties: {
    taskId: taskIdProperty,
    camera: {
      type: 'object',
      description:
        '只更新提供的字段; position/target/fov/near/far 至少提供一个',
      properties: captureCameraProperties,
      additionalProperties: false,
    },
  },
  required: ['taskId', 'camera'],
  additionalProperties: false,
}

const orbitCaptureTaskInput: JsonSchema = {
  type: 'object',
  properties: {
    taskId: taskIdProperty,
    deltaTheta: {
      type: 'number',
      description: '方位角增量(弧度,正值绕瞄准点逆时针,俯视)',
    },
    deltaPhi: {
      type: 'number',
      description: '极角增量(弧度,正值向水平方向下压)',
    },
  },
  required: ['taskId', 'deltaTheta', 'deltaPhi'],
  additionalProperties: false,
}

const panCaptureTaskInput: JsonSchema = {
  type: 'object',
  properties: {
    taskId: taskIdProperty,
    deltaX: {type: 'number', description: '沿相机右方向平移(世界单位)'},
    deltaY: {type: 'number', description: '沿相机上方向平移(世界单位)'},
  },
  required: ['taskId', 'deltaX', 'deltaY'],
  additionalProperties: false,
}

const dollyCaptureTaskInput: JsonSchema = {
  type: 'object',
  properties: {
    taskId: taskIdProperty,
    delta: {
      type: 'number',
      description: '沿视线的距离增量(正值 = 靠近瞄准点,负值 = 拉远)',
    },
  },
  required: ['taskId', 'delta'],
  additionalProperties: false,
}

const jobIdOutput: JsonSchema = {
  type: 'object',
  properties: {jobId: {type: 'string'}},
  required: ['jobId'],
}

const voidOutput: JsonSchema = {
  type: 'object',
  additionalProperties: false,
}

const fileDescriptorSchema: JsonSchema = {
  type: 'object',
  description:
    'HTTP:导出文件描述(经 GET /v1/files/:id 下载);JS 结果为 StillExportResult/VideoExportResult(blob 不序列化)',
  properties: {
    warnings: rootMotionDiagnosticsSchema,
    fileId: {type: 'string', description: '桥接临时文件 id'},
    fileName: {type: 'string'},
    mimeType: {type: 'string'},
    size: {type: 'number', description: '字节数'},
    width: {type: 'number'},
    height: {type: 'number'},
    renderMode: {type: 'string', enum: ['styled', 'clay']},
    timeMs: {type: 'number'},
    fps: {type: 'number'},
    durationMs: {type: 'number'},
    codec: {type: 'string'},
    encoding: {type: 'string', enum: ['webcodecs', 'mediarecorder']},
    range: {
      type: 'object',
      properties: {
        startMs: {type: 'number'},
        endMs: {type: 'number'},
      },
      required: ['startMs', 'endMs'],
    },
  },
  required: ['fileId', 'fileName', 'mimeType', 'size'],
}

const COMMON_ERROR_CODES = [
  'API_DISPOSED',
  'SCENE_UNAVAILABLE',
  'INVALID_ARGUMENT',
  'INVALID_ID_KIND',
  'OBJECT_NOT_FOUND',
  'INVALID_STATE',
  'CAPABILITY_UNAVAILABLE',
  'FORBIDDEN',
  'JOB_CANCELLED',
  'INTERNAL_ERROR',
] as const

const CAPTURE_TASK_ERROR_CODES = [
  'API_DISPOSED',
  'SCENE_UNAVAILABLE',
  'INVALID_ARGUMENT',
  'OBJECT_NOT_FOUND',
  'INVALID_STATE',
] as const

function resolveCameraKey(
  args: {cameraId?: string},
  controller: ReturnType<typeof getSceneExportController> & {},
  commandName: string,
): string {
  let cameraKey: string | undefined
  if (args.cameraId !== undefined) {
    const id = parseSceneObjectId(args.cameraId)
    if (id.kind !== 'camera') {
      throw new AgentApiError(
        'INVALID_ID_KIND',
        `${commandName} 只接受相机对象 ID: ${args.cameraId}`,
        {details: {cameraId: args.cameraId}},
      )
    }
    if (!controller.hasCamera(id.key)) {
      throw new AgentApiError(
        'OBJECT_NOT_FOUND',
        `相机不存在: ${args.cameraId}`,
        {details: {cameraId: args.cameraId}},
      )
    }
    cameraKey = id.key
  }
  const resolved = cameraKey ?? controller.getActiveCameraKey()
  if (!resolved) {
    throw new AgentApiError(
      'INVALID_STATE',
      `没有活动相机,无法执行 ${commandName}(先创建相机或指定 cameraId)`,
    )
  }
  return resolved
}

function requireController() {
  const controller = getSceneExportController()
  if (!controller) {
    throw new AgentApiError(
      'SCENE_UNAVAILABLE',
      '场景导出控制器未注册(场景尚未挂载)',
    )
  }
  return controller
}

function assertVideoRangeWithinSequence(
  runtime: AgentRuntime,
  range: VideoExportArgs['range'],
): void {
  if (!range) return
  const lengthMs = Math.max(
    0,
    val(runtime.sheet.sequence.pointer.length) * 1000,
  )
  if (range.endMs > lengthMs + 1e-6) {
    throw new AgentApiError(
      'INVALID_ARGUMENT',
      `range.endMs 超出 sequence 长度 ${lengthMs}ms`,
      {details: {range, sequenceLengthMs: lengthMs}},
    )
  }
}

export function registerExportCommands(
  registry: AgentCommandRegistry,
  runtime: AgentRuntime,
): void {
  registry.register<CaptureFrameArgs, {jobId: string}>({
    name: 'exports.captureFrame',
    kind: 'job',
    stateDomain: 'session',
    undoable: 'none',
    completion: 'loaded',
    cancelable: true,
    inputSchema: captureFrameInput,
    outputSchema: jobIdOutput,
    jobResultSchema: fileDescriptorSchema,
    errorCodes: [
      'API_DISPOSED',
      'SCENE_UNAVAILABLE',
      'INVALID_ARGUMENT',
      'OBJECT_NOT_FOUND',
      'INVALID_STATE',
      'CAPABILITY_UNAVAILABLE',
      'JOB_CANCELLED',
      'INTERNAL_ERROR',
    ],
    validate: validateCaptureFrameArgs,
    execute: async (args) => captureFrame(runtime, args),
  })

  registry.register<CreateCaptureTaskArgs, {taskId: string}>({
    name: 'exports.createCaptureTask',
    kind: 'mutation',
    stateDomain: 'session',
    undoable: 'none',
    inputSchema: createCaptureTaskInput,
    outputSchema: taskIdSchema,
    errorCodes: ['API_DISPOSED', 'SCENE_UNAVAILABLE', 'INVALID_ARGUMENT'],
    validate: validateCreateCaptureTaskArgs,
    execute: async ({camera}) => createCaptureTask(runtime, camera),
  })

  registry.register<UpdateCaptureTaskArgs, void>({
    name: 'exports.updateCaptureTask',
    kind: 'mutation',
    stateDomain: 'session',
    undoable: 'none',
    inputSchema: updateCaptureTaskInput,
    outputSchema: voidOutput,
    errorCodes: CAPTURE_TASK_ERROR_CODES,
    validate: validateUpdateCaptureTaskArgs,
    execute: async (args) => updateCaptureTask(runtime, args),
  })

  registry.register<OrbitCaptureTaskArgs, void>({
    name: 'exports.orbitCaptureTask',
    kind: 'mutation',
    stateDomain: 'session',
    undoable: 'none',
    inputSchema: orbitCaptureTaskInput,
    outputSchema: voidOutput,
    errorCodes: CAPTURE_TASK_ERROR_CODES,
    validate: validateOrbitCaptureTaskArgs,
    execute: async (args) => orbitCaptureTask(runtime, args),
  })

  registry.register<PanCaptureTaskArgs, void>({
    name: 'exports.panCaptureTask',
    kind: 'mutation',
    stateDomain: 'session',
    undoable: 'none',
    inputSchema: panCaptureTaskInput,
    outputSchema: voidOutput,
    errorCodes: CAPTURE_TASK_ERROR_CODES,
    validate: validatePanCaptureTaskArgs,
    execute: async (args) => panCaptureTask(runtime, args),
  })

  registry.register<DollyCaptureTaskArgs, void>({
    name: 'exports.dollyCaptureTask',
    kind: 'mutation',
    stateDomain: 'session',
    undoable: 'none',
    inputSchema: dollyCaptureTaskInput,
    outputSchema: voidOutput,
    errorCodes: CAPTURE_TASK_ERROR_CODES,
    validate: validateDollyCaptureTaskArgs,
    execute: async (args) => dollyCaptureTask(runtime, args),
  })

  registry.register<ReleaseCaptureTaskArgs, {released: true}>({
    name: 'exports.releaseCaptureTask',
    kind: 'mutation',
    stateDomain: 'session',
    undoable: 'none',
    inputSchema: taskIdSchema,
    outputSchema: {
      type: 'object',
      properties: {released: {type: 'boolean', enum: [true]}},
      required: ['released'],
      additionalProperties: false,
    },
    errorCodes: ['API_DISPOSED', 'INVALID_ARGUMENT', 'OBJECT_NOT_FOUND'],
    validate: validateReleaseCaptureTaskArgs,
    execute: async ({taskId}) => releaseCaptureTask(runtime, taskId),
  })

  registry.register<StillExportArgs, {jobId: string}>({
    name: 'exports.captureStill',
    kind: 'job',
    stateDomain: 'session',
    undoable: 'none',
    completion: 'loaded',
    cancelable: true,
    inputSchema: captureStillInput,
    outputSchema: jobIdOutput,
    jobResultSchema: fileDescriptorSchema,
    errorCodes: COMMON_ERROR_CODES,
    validate: validateStillExportArgs,
    execute: async (args) => {
      runtime.assertActive()
      const controller = requireController()
      controller.assertCanStart()
      const cameraKey = resolveCameraKey(
        args,
        controller,
        'exports.captureStill',
      )
      const {jobId} = runtime.jobs.start<StillExportResult>({
        kind: 'exports.captureStill',
        cancelable: true,
        execute: async (controls) => {
          const result = await controller.captureStill({
            ...args,
            cameraKey,
            signal: controls.signal,
            onProgress: (progress) => controls.update({progress}),
          })
          controls.update({phase: 'loaded', progress: 1})
          return result
        },
      })
      return {jobId}
    },
  })

  registry.register<VideoExportArgs, {jobId: string}>({
    name: 'exports.startVideo',
    kind: 'job',
    stateDomain: 'session',
    undoable: 'none',
    completion: 'loaded',
    cancelable: true,
    inputSchema: startVideoInput,
    outputSchema: jobIdOutput,
    jobResultSchema: fileDescriptorSchema,
    errorCodes: COMMON_ERROR_CODES,
    validate: validateVideoExportArgs,
    execute: async (args) => {
      runtime.assertActive()
      const controller = requireController()
      controller.assertCanStart()
      const cameraKey = resolveCameraKey(args, controller, 'exports.startVideo')
      assertVideoRangeWithinSequence(runtime, args.range)
      const {jobId} = runtime.jobs.start<VideoExportResult>({
        kind: 'exports.startVideo',
        cancelable: true,
        execute: async (controls) => {
          const result = await controller.startVideo({
            ...args,
            cameraKey,
            signal: controls.signal,
            onProgress: (progress) => controls.update({progress}),
            onFallback: (message) =>
              console.warn(`[exports.startVideo] ${message}`),
          })
          if (!result) {
            throw new AgentApiError('INTERNAL_ERROR', '视频导出未产出文件')
          }
          controls.update({phase: 'loaded', progress: 1})
          return result
        },
      })
      return {jobId}
    },
  })
}
