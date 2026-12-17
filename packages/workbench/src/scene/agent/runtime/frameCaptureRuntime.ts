import {val} from '@dreamerbird/core'
import {PerspectiveCamera, Spherical, Vector3} from 'three'
import {
  getIsolatedExportRenderContext,
  type ExportRenderContext,
} from '../../videoExport/exportRenderContext'
import {startStillExport} from '../../videoExport/previsExporter'
import {
  resolveRenderOptions,
  type CaptureFrameArgs,
  type DollyCaptureTaskArgs,
  type OrbitCaptureTaskArgs,
  type PanCaptureTaskArgs,
  type RuntimeCaptureCameraOptions,
  type UpdateCaptureTaskArgs,
} from '../../videoExport/previsTypes'
import {AgentApiError} from '../errors'
import type {AgentRuntime} from '../runtime'
import type {Vec3} from '../types'

export type CaptureTask = {
  readonly camera: PerspectiveCamera
  /** 临时相机的瞄准点;orbit/pan/dolly 围绕它计算 */
  readonly target: Vector3
  jobId?: string
}

const busyContexts = new WeakSet<ExportRenderContext>()
const MIN_CAPTURE_DISTANCE = 0.01
const EPSILON = 1e-9

function requireIsolatedContext() {
  const registration = getIsolatedExportRenderContext()
  if (!registration) {
    throw new AgentApiError('SCENE_UNAVAILABLE', '隔离的帧捕获场景尚未挂载')
  }
  return registration
}

function requireCaptureTask(
  runtime: AgentRuntime,
  taskId: string,
): CaptureTask {
  const task = runtime.captureTasks.get(taskId)
  if (!task) {
    throw new AgentApiError('OBJECT_NOT_FOUND', `捕获任务不存在: ${taskId}`, {
      details: {taskId},
    })
  }
  return task
}

function requireIdleCaptureContext() {
  const registration = requireIsolatedContext()
  if (busyContexts.has(registration.context)) {
    throw new AgentApiError(
      'INVALID_STATE',
      '已有帧捕获任务进行中,无法修改临时相机',
    )
  }
  return registration
}

function vec3ToVector(value: Vec3): Vector3 {
  return new Vector3(value.x, value.y, value.z)
}

function assertCameraGeometry(
  position: Vector3,
  target: Vector3,
  near: number,
  far: number,
): void {
  if (!(position.distanceToSquared(target) > EPSILON)) {
    throw new AgentApiError(
      'INVALID_ARGUMENT',
      'camera.position 和 camera.target 必须形成有效的观察方向',
    )
  }
  if (!(near > 0 && far > near)) {
    throw new AgentApiError(
      'INVALID_ARGUMENT',
      '相机裁剪面必须满足 0 < near < far',
    )
  }
}

function applyCaptureCamera(
  task: CaptureTask,
  next: {
    position: Vector3
    target: Vector3
    fov: number
    near: number
    far: number
  },
): void {
  assertCameraGeometry(next.position, next.target, next.near, next.far)
  task.camera.position.copy(next.position)
  task.target.copy(next.target)
  task.camera.fov = next.fov
  task.camera.near = next.near
  task.camera.far = next.far
  task.camera.lookAt(task.target)
  task.camera.updateProjectionMatrix()
  task.camera.updateMatrixWorld(true)
  if (!task.camera.projectionMatrix.elements.every(Number.isFinite)) {
    throw new AgentApiError('INVALID_ARGUMENT', '无效的相机投影矩阵')
  }
}

export function createCaptureTask(
  runtime: AgentRuntime,
  {position, target, fov, near, far}: RuntimeCaptureCameraOptions,
): {taskId: string} {
  runtime.assertCurrent()
  requireIsolatedContext()
  const camera = new PerspectiveCamera(fov, 1, near, far)
  if (!camera.projectionMatrix.elements.every(Number.isFinite)) {
    throw new AgentApiError('INVALID_ARGUMENT', '无效的相机投影矩阵')
  }
  camera.position.set(position.x, position.y, position.z)
  const targetVector = vec3ToVector(target)
  camera.lookAt(targetVector)
  camera.updateMatrixWorld(true)
  const taskId = camera.uuid
  runtime.captureTasks.set(taskId, {camera, target: targetVector})
  return {taskId}
}

export function updateCaptureTask(
  runtime: AgentRuntime,
  {taskId, camera: patch}: UpdateCaptureTaskArgs,
): void {
  runtime.assertCurrent()
  requireIdleCaptureContext()
  const task = requireCaptureTask(runtime, taskId)
  applyCaptureCamera(task, {
    position: patch.position
      ? vec3ToVector(patch.position)
      : task.camera.position.clone(),
    target: patch.target ? vec3ToVector(patch.target) : task.target.clone(),
    fov: patch.fov ?? task.camera.fov,
    near: patch.near ?? task.camera.near,
    far: patch.far ?? task.camera.far,
  })
}

export function orbitCaptureTask(
  runtime: AgentRuntime,
  {taskId, deltaTheta, deltaPhi}: OrbitCaptureTaskArgs,
): void {
  runtime.assertCurrent()
  requireIdleCaptureContext()
  const task = requireCaptureTask(runtime, taskId)
  const offset = task.camera.position.clone().sub(task.target)
  const spherical = new Spherical().setFromVector3(offset)
  spherical.theta += deltaTheta
  spherical.phi += deltaPhi
  spherical.makeSafe()
  task.camera.position
    .copy(task.target)
    .add(new Vector3().setFromSpherical(spherical))
  task.camera.lookAt(task.target)
  task.camera.updateMatrixWorld(true)
}

export function panCaptureTask(
  runtime: AgentRuntime,
  {taskId, deltaX, deltaY}: PanCaptureTaskArgs,
): void {
  runtime.assertCurrent()
  requireIdleCaptureContext()
  const task = requireCaptureTask(runtime, taskId)
  task.camera.updateMatrixWorld(true)
  const offset = new Vector3()
    .setFromMatrixColumn(task.camera.matrixWorld, 0)
    .multiplyScalar(deltaX)
    .add(
      new Vector3()
        .setFromMatrixColumn(task.camera.matrixWorld, 1)
        .multiplyScalar(deltaY),
    )
  if (offset.lengthSq() <= EPSILON) return
  task.camera.position.add(offset)
  task.target.add(offset)
  task.camera.lookAt(task.target)
  task.camera.updateMatrixWorld(true)
}

export function dollyCaptureTask(
  runtime: AgentRuntime,
  {taskId, delta}: DollyCaptureTaskArgs,
): void {
  runtime.assertCurrent()
  requireIdleCaptureContext()
  const task = requireCaptureTask(runtime, taskId)
  const offset = task.camera.position.clone().sub(task.target)
  const distance = offset.length()
  if (distance <= EPSILON) return
  const minDistance = Math.min(
    distance,
    Math.max(task.camera.near, MIN_CAPTURE_DISTANCE),
  )
  const nextDistance = Math.max(minDistance, distance - delta)
  if (Math.abs(nextDistance - distance) <= EPSILON) return
  task.camera.position.copy(task.target).add(offset.setLength(nextDistance))
  task.camera.lookAt(task.target)
  task.camera.updateMatrixWorld(true)
}

export function releaseCaptureTask(
  runtime: AgentRuntime,
  taskId: string,
): {released: true} {
  runtime.assertCurrent()
  const task = requireCaptureTask(runtime, taskId)
  runtime.captureTasks.delete(taskId)
  if (task.jobId && runtime.jobs.get(task.jobId).state === 'running') {
    runtime.jobs.cancel(task.jobId)
  }
  return {released: true}
}

export function captureFrame(
  runtime: AgentRuntime,
  args: CaptureFrameArgs,
): {jobId: string} {
  runtime.assertCurrent()
  const {context, signal: sceneSignal} = requireIsolatedContext()
  const {camera: reference, timeMs} = args
  const task = reference.taskId
    ? requireCaptureTask(runtime, reference.taskId)
    : undefined
  const camera = reference.observe
    ? new PerspectiveCamera()
    : reference.key === undefined
      ? task?.camera
      : context.getCamera(reference.key)
  if (!camera) {
    throw new AgentApiError(
      'OBJECT_NOT_FOUND',
      `相机不存在: ${reference.key}`,
      {details: {cameraKey: reference.key}},
    )
  }
  const sequence = runtime.sheet.sequence
  const sequenceLengthMs = Math.max(0, val(sequence.pointer.length) * 1000)
  if (timeMs > sequenceLengthMs) {
    throw new AgentApiError('INVALID_ARGUMENT', 'timeMs 超出 sequence 长度', {
      details: {timeMs, sequenceLengthMs},
    })
  }
  if (busyContexts.has(context)) {
    throw new AgentApiError('INVALID_STATE', '已有帧捕获任务进行中')
  }
  const options = resolveRenderOptions(
    reference.observe ? {...args, output: {width: 512, height: 512}} : args,
    context.getCanvasSize(),
  )
  busyContexts.add(context)
  let locked = true
  const unlock = () => {
    if (!locked) return
    locked = false
    busyContexts.delete(context)
  }

  const {jobId} = runtime.jobs.start({
    kind: 'exports.captureFrame',
    cancelable: true,
    execute: async (controls) => {
      try {
        if (
          controls.signal.aborted ||
          sceneSignal.aborted ||
          (reference.taskId &&
            runtime.captureTasks.get(reference.taskId) !== task)
        ) {
          throw new AgentApiError('JOB_CANCELLED', '帧捕获已取消')
        }
        const handle = startStillExport({
          ...(reference.observe && {
            observe: reference.observe,
            quality: args.quality,
          }),
          context,
          sequence,
          camera,
          timeMs,
          options,
          signal: controls.signal,
          onProgress: (progress) => controls.update({progress}),
        })
        const abortOnUnmount = () => {
          handle.abort()
          unlock()
        }
        sceneSignal.addEventListener('abort', abortOnUnmount, {once: true})
        controls.signal.addEventListener('abort', unlock, {once: true})
        try {
          const result = await handle.done
          controls.update({phase: 'loaded', progress: 1})
          return result
        } finally {
          sceneSignal.removeEventListener('abort', abortOnUnmount)
          controls.signal.removeEventListener('abort', unlock)
        }
      } finally {
        unlock()
      }
    },
  })
  if (task) task.jobId = jobId
  return {jobId}
}
