/**
 * exports.captureStill / exports.startVideo 命令 + 场景控制器契约。
 *
 * 真实使用 core project/sheet、真实 exportRuntime 控制器与参数解析;
 * 只把真正的像素/编码核心替换成可控句柄,以便验证任务状态、错误映射、
 * 取消/dispose 和参数透传。
 */
import {getProject, val} from '@dreamerbird/core'
import {privateAPI} from '@dreamerbird/core'
import {PerspectiveCamera, Scene, Vector3} from 'three'
import {AgentApiError} from '../errors'
import type {CommandContext, JobSnapshot} from '../types'
import type {ExportSink} from '../../videoExport/sinks'
import type {PrevisExportHandle} from '../../videoExport/previsExporter'
import type {
  StillExportResult,
  VideoExportResult,
} from '../../videoExport/previsTypes'
import type {ExportRenderContext} from '../../videoExport/exportRenderContext'

type FakeTask = {
  kind: 'still' | 'video'
  args: Record<string, unknown>
  handle: PrevisExportHandle<StillExportResult | VideoExportResult>
  resolve: (result: StillExportResult | VideoExportResult) => void
  reject: (error: unknown) => void
  restoreCalls: number
  finishEarlyCalls: number
  abortCalls: number
}

let tasks: FakeTask[] = []

jest.doMock('../../videoExport/previsExporter', () => {
  const __esModule = true
  function makeTask(kind: 'still' | 'video', args: Record<string, unknown>) {
    let resolve!: (result: StillExportResult | VideoExportResult) => void
    let reject!: (error: unknown) => void
    const done = new Promise<StillExportResult | VideoExportResult>(
      (res, rej) => {
        resolve = res
        reject = rej
      },
    )
    const task = {
      kind,
      args,
      restoreCalls: 0,
      finishEarlyCalls: 0,
      abortCalls: 0,
    } as FakeTask
    const restore = () => {
      task.restoreCalls += 1
    }
    const abort = () => {
      task.abortCalls += 1
      reject(new AgentApiError('JOB_CANCELLED', '导出已取消'))
      restore()
    }
    task.handle = {
      done,
      abort,
      finishEarly: () => {
        task.finishEarlyCalls += 1
      },
      restoreNow: restore,
    }
    task.resolve = (result) => {
      resolve(result)
    }
    task.reject = (error) => {
      reject(error)
    }
    ;(args.signal as AbortSignal | undefined)?.addEventListener(
      'abort',
      abort,
      {once: true},
    )
    tasks.push(task)
    return task.handle
  }
  return {
    __esModule,
    startStillExport: (args: Record<string, unknown>) =>
      makeTask('still', args),
    startVideoExport: (args: Record<string, unknown>) =>
      makeTask('video', args),
  }
})

const {AgentCommandRegistry} =
  require('../registry') as typeof import('../registry')
const {createAgentRuntime} =
  require('../runtime') as typeof import('../runtime')
const {registerExportCommands} =
  require('./exports') as typeof import('./exports')
const {registerJobCommands} = require('./jobs') as typeof import('./jobs')
const {registerSceneCommands} = require('./scene') as typeof import('./scene')
const {createSceneExportController, registerSceneExportController} =
  require('../runtime/exportRuntime') as typeof import('../runtime/exportRuntime')
const {registerExportRenderContext} =
  require('../../videoExport/exportRenderContext') as typeof import('../../videoExport/exportRenderContext')
const {AgentApiError: RuntimeAgentApiError} =
  require('../errors') as typeof import('../errors')

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
  tasks = []
})

const ctx = (): CommandContext => ({
  requestId: 'test',
  signal: new AbortController().signal,
})

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
let projectSeq = 0

function fakeVideoResult(): VideoExportResult {
  const blob = new Blob(['video-bytes'], {type: 'video/mp4'})
  return {
    blob,
    fileName: '镜头-test.mp4',
    mimeType: 'video/mp4',
    size: blob.size,
    width: 1920,
    height: 1080,
    fps: 30,
    durationMs: 1000,
    codec: 'avc1.640028',
    encoding: 'webcodecs',
    renderMode: 'clay',
    range: {startMs: 0, endMs: 1000},
  }
}

function fakeStillResult(): StillExportResult {
  const blob = new Blob(['png-bytes'], {type: 'image/png'})
  return {
    blob,
    fileName: '镜头-test.png',
    mimeType: 'image/png',
    size: blob.size,
    width: 800,
    height: 600,
    renderMode: 'clay',
    timeMs: 500,
  }
}

function makeFakeRenderContext(canvas = {width: 1920, height: 1080}) {
  const context: ExportRenderContext = {
    renderer: {} as never,
    scene: {} as never,
    getCamera: () => ({}) as never,
    getCanvasSize: () => canvas,
    getFrameloop: () => 'demand' as const,
    setFrameloop: () => {},
    advance: () => {},
    invalidate: () => {},
  }
  return context
}

function makeScene({
  withController = true,
  withContext = true,
  isReadOnly,
}: {
  withController?: boolean
  withContext?: boolean
  isReadOnly?: () => boolean
} = {}) {
  const project = getProject(`previs-exports-${++projectSeq}`)
  const sheet = project.sheet('Scene')
  const runtime = createAgentRuntime({
    project,
    sheet,
    library: {} as never,
    getWorkbench: () => undefined,
    subscribeHistoric: () => () => {},
  })
  const registry = new AgentCommandRegistry()
  registerExportCommands(registry, runtime)
  registerJobCommands(registry, runtime)
  registerSceneCommands(registry, runtime)

  if (withContext) {
    cleanups.push(registerExportRenderContext(makeFakeRenderContext()))
  }

  const scene = {
    cameras: ['Cam 1', 'Cam 2'],
    activeCameraKey: 'Cam 1' as string | null,
    shotView: false,
    exporting: false,
    handle: null as unknown,
    lockedCamera: null as string | null,
  }
  const controller = createSceneExportController({
    sheet,
    isReadOnly,
    getActiveCameraKey: () => scene.activeCameraKey,
    hasCamera: (key) => scene.cameras.includes(key),
    setActiveCamera: (key) => {
      scene.activeCameraKey = key
    },
    isExporting: () => scene.exporting,
    getShotView: () => scene.shotView,
    setShotView: (on) => {
      scene.shotView = on
    },
    setExporting: (on) => {
      scene.exporting = on
    },
    setActiveHandle: (handle) => {
      scene.handle = handle
    },
    lockExportCamera: (key) => {
      scene.lockedCamera = key
    },
  })
  if (withController) {
    cleanups.push(registerSceneExportController(controller))
  }
  cleanups.push(
    () => controller.dispose(),
    () => runtime.dispose(),
  )
  return {registry, runtime, controller, scene, sheet, project}
}

async function settleJob(
  runtime: ReturnType<typeof makeScene>['runtime'],
  jobId: string,
): Promise<JobSnapshot> {
  for (let i = 0; i < 80; i++) {
    const snapshot = runtime.jobs.get(jobId)
    if (['succeeded', 'failed', 'cancelled'].includes(snapshot.state)) {
      return snapshot
    }
    await tick()
  }
  return runtime.jobs.get(jobId)
}

async function startCommand(
  registry: ReturnType<typeof makeScene>['registry'],
  name: 'exports.captureFrame' | 'exports.captureStill' | 'exports.startVideo',
  args: unknown = {},
): Promise<string> {
  const result = (await registry.execute(
    name,
    {...(args as object)},
    ctx(),
  )) as {
    jobId: string
  }
  return result.jobId
}

describe('exports.captureFrame', () => {
  const cameraOptions = {
    position: {x: 1, y: 2, z: 3},
    target: {x: 1, y: 2, z: 0},
    fov: 42,
    near: 0.5,
    far: 60,
  }

  function mountIsolatedContext() {
    const scene = new Scene()
    const formalCamera = new PerspectiveCamera()
    scene.add(formalCamera)
    const context: ExportRenderContext = {
      ...makeFakeRenderContext(),
      isolated: true,
      scene,
      getCamera: (key: string) => (key === 'Cam 2' ? formalCamera : null),
    }
    const unmount = registerExportRenderContext(context)
    cleanups.push(unmount)
    return {context, formalCamera, unmount}
  }

  async function createTask(
    registry: ReturnType<typeof makeScene>['registry'],
  ) {
    const result = (await registry.execute(
      'exports.createCaptureTask',
      {camera: cameraOptions},
      ctx(),
    )) as {taskId: string}
    return result.taskId
  }

  test('uses the isolated sequence and formal camera without switching the viewer', async () => {
    const viewer = makeScene()
    const isolated = makeScene({withController: false, withContext: false})
    const {context, formalCamera} = mountIsolatedContext()
    viewer.sheet.sequence.position = 1
    const viewerBefore = {...viewer.scene}

    const jobId = await startCommand(
      isolated.registry,
      'exports.captureFrame',
      {
        camera: {key: 'Cam 2'},
        timeMs: 500,
        output: {width: 800, height: 600},
      },
    )

    expect(tasks[0]?.args).toMatchObject({
      timeMs: 500,
      options: {width: 800, height: 600},
    })
    expect(tasks[0]?.args.context).toBe(context)
    expect(tasks[0]?.args.sequence).toBe(isolated.sheet.sequence)
    expect(tasks[0]?.args.camera).toBe(formalCamera)
    tasks[0]!.resolve(fakeStillResult())
    await expect(settleJob(isolated.runtime, jobId)).resolves.toMatchObject({
      kind: 'exports.captureFrame',
      state: 'succeeded',
      phase: 'loaded',
      result: {mimeType: 'image/png', timeMs: 500},
    })
    expect(viewer.scene).toEqual(viewerBefore)
    expect(viewer.sheet.sequence.position).toBe(1)
  })

  test('requires an isolated renderer and fails instead of choosing another camera', async () => {
    const {registry} = makeScene()
    const args = {camera: {key: 'Cam 2'}, timeMs: 0}
    await expect(
      startCommand(registry, 'exports.captureFrame', args),
    ).rejects.toMatchObject({code: 'SCENE_UNAVAILABLE'})
    mountIsolatedContext()
    await expect(
      startCommand(registry, 'exports.captureFrame', {
        ...args,
        camera: {key: 'Cam 1'},
      }),
    ).rejects.toMatchObject({code: 'OBJECT_NOT_FOUND'})
    expect(tasks).toHaveLength(0)
  })

  test.each([
    {timeMs: 0},
    {camera: {key: 'Cam 2'}},
    {camera: {key: 'Cam 2', taskId: 'ambiguous'}, timeMs: 0},
    {camera: {key: 'Cam 2'}, timeMs: -1},
    {camera: {key: 'Cam 2'}, timeMs: Infinity},
    {camera: {key: 'Cam 2'}, timeMs: 1_000_000},
  ])(
    'validates the explicit reference and time before exporting (%j)',
    async (args) => {
      const {registry} = makeScene()
      mountIsolatedContext()
      await expect(
        startCommand(registry, 'exports.captureFrame', args),
      ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
      expect(tasks).toHaveLength(0)
    },
  )

  test('temporary cameras stay out of project state, camera lists and the scene graph', async () => {
    const {registry, runtime, sheet, project} = makeScene()
    const {context} = mountIsolatedContext()
    const historic = JSON.stringify(val(privateAPI(project).pointers.historic))
    const before = await registry.execute('objects.list', {}, ctx())
    const taskId = await createTask(registry)
    const jobId = await startCommand(registry, 'exports.captureFrame', {
      camera: {taskId},
      timeMs: 0,
    })
    const camera = tasks[0]?.args.camera as PerspectiveCamera
    expect(camera).toBeInstanceOf(PerspectiveCamera)
    expect(camera.position.toArray()).toEqual([1, 2, 3])
    expect(
      camera.getWorldDirection(new Vector3()).distanceTo(new Vector3(0, 0, -1)),
    ).toBe(0)
    expect(camera).toMatchObject({fov: 42, near: 0.5, far: 60, parent: null})
    expect(context.scene.children).toHaveLength(1)
    expect(sheet.sequence.position).toBe(0)
    expect(runtime.revision).toBe(1)
    await expect(registry.execute('objects.list', {}, ctx())).resolves.toEqual(
      before,
    )
    expect(JSON.stringify(val(privateAPI(project).pointers.historic))).toBe(
      historic,
    )
    tasks[0]!.resolve(fakeStillResult())
    await settleJob(runtime, jobId)
  })

  test('rejects invalid camera geometry and projection', async () => {
    const {registry} = makeScene()
    mountIsolatedContext()
    for (const camera of [
      {...cameraOptions, target: cameraOptions.position},
      {...cameraOptions, position: {x: NaN, y: 0, z: 0}},
      {...cameraOptions, fov: 180},
      {...cameraOptions, near: 0},
      {...cameraOptions, far: 0.25},
    ]) {
      await expect(
        registry.execute('exports.createCaptureTask', {camera}, ctx()),
      ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
    }
  })

  test('release cancels just the task capture and invalidates its camera handle', async () => {
    const {registry, runtime} = makeScene()
    mountIsolatedContext()
    const taskId = await createTask(registry)
    const args = {camera: {taskId}, timeMs: 0}
    const jobId = await startCommand(registry, 'exports.captureFrame', args)
    await expect(
      startCommand(registry, 'exports.captureFrame', {
        camera: {key: 'Cam 2'},
        timeMs: 0,
      }),
    ).rejects.toMatchObject({code: 'INVALID_STATE'})

    await expect(
      registry.execute('exports.releaseCaptureTask', {taskId}, ctx()),
    ).resolves.toEqual({released: true})
    expect(tasks[0]?.abortCalls).toBe(1)
    expect(runtime.jobs.get(jobId).state).toBe('cancelled')
    await expect(
      startCommand(registry, 'exports.captureFrame', args),
    ).rejects.toMatchObject({code: 'OBJECT_NOT_FOUND'})
    await expect(
      startCommand(registry, 'exports.captureFrame', {
        camera: {key: 'Cam 2'},
        timeMs: 0,
      }),
    ).resolves.toEqual(expect.any(String))
  })

  test('job cancellation and session disposal abort captures and free the renderer', async () => {
    const {registry, runtime} = makeScene()
    mountIsolatedContext()
    const taskId = await createTask(registry)
    const args = {camera: {taskId}, timeMs: 0}
    const jobId = await startCommand(registry, 'exports.captureFrame', args)
    runtime.jobs.cancel(jobId)
    expect(tasks[0]?.abortCalls).toBe(1)
    const nextJobId = await startCommand(registry, 'exports.captureFrame', args)

    runtime.dispose()
    expect(tasks[1]?.abortCalls).toBe(1)
    expect(runtime.jobs.get(nextJobId)).toMatchObject({
      state: 'cancelled',
      error: {code: 'API_DISPOSED'},
    })
    expect(runtime.captureTasks.size).toBe(0)
    const next = makeScene({withContext: false})
    await expect(
      startCommand(next.registry, 'exports.captureFrame', args),
    ).rejects.toMatchObject({code: 'OBJECT_NOT_FOUND'})
    await expect(
      startCommand(next.registry, 'exports.captureFrame', {
        camera: {key: 'Cam 2'},
        timeMs: 0,
      }),
    ).resolves.toEqual(expect.any(String))
  })

  test('unmounting the isolated scene aborts its pending frame', async () => {
    const {registry, runtime} = makeScene({withContext: false})
    const {unmount} = mountIsolatedContext()
    const args = {camera: {key: 'Cam 2'}, timeMs: 0}
    const jobId = await startCommand(registry, 'exports.captureFrame', args)
    unmount()

    expect(tasks[0]?.abortCalls).toBe(1)
    await expect(settleJob(runtime, jobId)).resolves.toMatchObject({
      state: 'cancelled',
      error: {code: 'JOB_CANCELLED'},
    })
    await expect(
      startCommand(registry, 'exports.captureFrame', args),
    ).rejects.toMatchObject({code: 'SCENE_UNAVAILABLE'})
  })

  test('update moves the task camera in place and supports partial patches', async () => {
    const {registry, runtime, sheet, project} = makeScene()
    const {context, formalCamera} = mountIsolatedContext()
    const taskId = await createTask(registry)
    const task = runtime.captureTasks.get(taskId)!
    sheet.sequence.position = 1.25
    const historic = JSON.stringify(val(privateAPI(project).pointers.historic))
    const revision = runtime.revision
    const objects = await registry.execute('objects.list', {}, ctx())

    await expect(
      registry.execute(
        'exports.updateCaptureTask',
        {
          taskId,
          camera: {
            position: {x: 2, y: 3, z: 5},
            target: {x: 0, y: 1, z: 0},
            fov: 35,
            near: 0.2,
            far: 80,
          },
        },
        ctx(),
      ),
    ).resolves.toBeUndefined()

    expect(task.camera.position.toArray()).toEqual([2, 3, 5])
    expect(task.target.toArray()).toEqual([0, 1, 0])
    expect(task.camera).toMatchObject({fov: 35, near: 0.2, far: 80})
    const direction = task.camera.getWorldDirection(new Vector3())
    expect(
      direction.distanceTo(new Vector3(-2, -2, -5).normalize()),
    ).toBeCloseTo(0)

    await registry.execute(
      'exports.updateCaptureTask',
      {taskId, camera: {fov: 28}},
      ctx(),
    )
    expect(task.camera.position.toArray()).toEqual([2, 3, 5])
    expect(task.target.toArray()).toEqual([0, 1, 0])
    expect(task.camera.fov).toBe(28)

    expect(sheet.sequence.position).toBe(1.25)
    expect(runtime.revision).toBe(revision)
    expect(context.scene.children).toHaveLength(1)
    expect(formalCamera.position.toArray()).toEqual([0, 0, 0])
    expect(formalCamera.quaternion.toArray()).toEqual([0, 0, 0, 1])
    await expect(registry.execute('objects.list', {}, ctx())).resolves.toEqual(
      objects,
    )
    expect(JSON.stringify(val(privateAPI(project).pointers.historic))).toBe(
      historic,
    )
  })

  test('orbit rotates the task camera around its target only', async () => {
    const {registry, runtime} = makeScene()
    mountIsolatedContext()
    const taskId = await createTask(registry)
    const task = runtime.captureTasks.get(taskId)!
    const radius = task.camera.position.distanceTo(task.target)

    await registry.execute(
      'exports.orbitCaptureTask',
      {taskId, deltaTheta: Math.PI / 2, deltaPhi: 0},
      ctx(),
    )

    expect(task.camera.position.x).toBeCloseTo(4)
    expect(task.camera.position.y).toBeCloseTo(2)
    expect(task.camera.position.z).toBeCloseTo(0)
    expect(task.camera.position.distanceTo(task.target)).toBeCloseTo(radius)
  })

  test('pan translates the task camera and target together', async () => {
    const {registry, runtime} = makeScene()
    mountIsolatedContext()
    const taskId = await createTask(registry)
    const task = runtime.captureTasks.get(taskId)!
    const direction = task.camera.getWorldDirection(new Vector3())

    await registry.execute(
      'exports.panCaptureTask',
      {taskId, deltaX: 1, deltaY: 2},
      ctx(),
    )

    expect(task.camera.position.toArray()).toEqual([2, 4, 3])
    expect(task.target.toArray()).toEqual([2, 4, 0])
    expect(
      task.camera.getWorldDirection(new Vector3()).distanceTo(direction),
    ).toBeCloseTo(0)
  })

  test('dolly moves the task camera along its view line and clamps at near', async () => {
    const {registry, runtime} = makeScene()
    mountIsolatedContext()
    const taskId = await createTask(registry)
    const task = runtime.captureTasks.get(taskId)!
    const distance = task.camera.position.distanceTo(task.target)

    await registry.execute(
      'exports.dollyCaptureTask',
      {taskId, delta: 1},
      ctx(),
    )
    expect(task.camera.position.distanceTo(task.target)).toBeCloseTo(
      distance - 1,
    )

    await registry.execute(
      'exports.dollyCaptureTask',
      {taskId, delta: 100},
      ctx(),
    )
    expect(task.camera.position.distanceTo(task.target)).toBeCloseTo(
      task.camera.near,
    )
  })

  test('task camera navigation leaves the user view, revision and playhead untouched', async () => {
    const viewer = makeScene()
    const {context, formalCamera} = mountIsolatedContext()
    const taskId = await createTask(viewer.registry)
    viewer.sheet.sequence.position = 0.75
    const viewerBefore = {...viewer.scene}
    const revision = viewer.runtime.revision
    const historic = JSON.stringify(
      val(privateAPI(viewer.project).pointers.historic),
    )
    const formalPosition = formalCamera.position.clone()
    const formalQuaternion = formalCamera.quaternion.toArray()

    await viewer.registry.execute(
      'exports.updateCaptureTask',
      {taskId, camera: {position: {x: 2, y: 3, z: 5}, fov: 35}},
      ctx(),
    )
    await viewer.registry.execute(
      'exports.orbitCaptureTask',
      {taskId, deltaTheta: 0.2, deltaPhi: 0.1},
      ctx(),
    )
    await viewer.registry.execute(
      'exports.panCaptureTask',
      {taskId, deltaX: 0.5, deltaY: -0.25},
      ctx(),
    )
    await viewer.registry.execute(
      'exports.dollyCaptureTask',
      {taskId, delta: 0.25},
      ctx(),
    )

    expect(viewer.scene).toEqual(viewerBefore)
    expect(viewer.sheet.sequence.position).toBe(0.75)
    expect(viewer.runtime.revision).toBe(revision)
    expect(formalCamera.position).toEqual(formalPosition)
    expect(formalCamera.quaternion.toArray()).toEqual(formalQuaternion)
    expect(context.scene.children).toHaveLength(1)
    expect(
      JSON.stringify(val(privateAPI(viewer.project).pointers.historic)),
    ).toBe(historic)
  })

  test('captureFrame sees the moved task camera', async () => {
    const {registry, runtime} = makeScene()
    mountIsolatedContext()
    const taskId = await createTask(registry)
    await registry.execute(
      'exports.updateCaptureTask',
      {taskId, camera: {position: {x: 0, y: 5, z: 0}}},
      ctx(),
    )
    const jobId = await startCommand(registry, 'exports.captureFrame', {
      camera: {taskId},
      timeMs: 0,
    })
    expect(tasks[0]?.args.camera).toBe(runtime.captureTasks.get(taskId)!.camera)
    tasks[0]!.resolve(fakeStillResult())
    await settleJob(runtime, jobId)
  })

  test('task camera edits reject invalid geometry and captures in flight', async () => {
    const {registry, runtime} = makeScene()
    mountIsolatedContext()
    const taskId = await createTask(registry)
    const jobId = await startCommand(registry, 'exports.captureFrame', {
      camera: {taskId},
      timeMs: 0,
    })

    for (const [name, args] of [
      ['exports.updateCaptureTask', {camera: {fov: 30}}],
      ['exports.orbitCaptureTask', {deltaTheta: 0.1, deltaPhi: 0}],
      ['exports.panCaptureTask', {deltaX: 1, deltaY: 0}],
      ['exports.dollyCaptureTask', {delta: 0.5}],
    ] as const) {
      await expect(
        registry.execute(name, {taskId, ...args}, ctx()),
      ).rejects.toMatchObject({code: 'INVALID_STATE'})
    }

    runtime.jobs.cancel(jobId)
    await settleJob(runtime, jobId)

    await expect(
      registry.execute(
        'exports.updateCaptureTask',
        {taskId, camera: {}},
        ctx(),
      ),
    ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
    await expect(
      registry.execute(
        'exports.updateCaptureTask',
        {taskId, camera: {near: 10, far: 5}},
        ctx(),
      ),
    ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
    await expect(
      registry.execute(
        'exports.updateCaptureTask',
        {taskId, camera: {position: {x: 1, y: 2, z: 0}}},
        ctx(),
      ),
    ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
    for (const [name, args] of [
      ['exports.orbitCaptureTask', {deltaTheta: Infinity, deltaPhi: 0}],
      ['exports.panCaptureTask', {deltaX: 0, deltaY: NaN}],
      ['exports.dollyCaptureTask', {delta: Infinity}],
    ] as const) {
      await expect(
        registry.execute(name, {taskId, ...args}, ctx()),
      ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
    }
  })

  test('task camera edits require an isolated context and a live task', async () => {
    const {registry} = makeScene({withContext: false})
    await expect(
      registry.execute(
        'exports.updateCaptureTask',
        {taskId: 'missing', camera: {fov: 30}},
        ctx(),
      ),
    ).rejects.toMatchObject({code: 'SCENE_UNAVAILABLE'})

    mountIsolatedContext()
    for (const [name, args] of [
      ['exports.updateCaptureTask', {camera: {fov: 30}}],
      ['exports.orbitCaptureTask', {deltaTheta: 0.1, deltaPhi: 0}],
      ['exports.panCaptureTask', {deltaX: 1, deltaY: 0}],
      ['exports.dollyCaptureTask', {delta: 0.5}],
    ] as const) {
      await expect(
        registry.execute(name, {taskId: 'missing', ...args}, ctx()),
      ).rejects.toMatchObject({code: 'OBJECT_NOT_FOUND'})
    }
  })
})

describe('legacy exports in a read-only viewer', () => {
  test('rejects new Agent commands before the controller changes the view', async () => {
    const {registry, scene} = makeScene({isReadOnly: () => true})
    const before = {...scene}
    for (const name of [
      'exports.captureStill',
      'exports.startVideo',
    ] as const) {
      await expect(
        startCommand(registry, name, {cameraId: 'camera:Cam 2'}),
      ).rejects.toMatchObject({code: 'FORBIDDEN'})
    }
    expect(scene).toEqual(before)
    expect(tasks).toHaveLength(0)
  })

  test.each(['pending', 'active'])(
    'cancel synchronously restores a %s preview and permits future work',
    async (phase) => {
      let readOnly = false
      const {controller, scene} = makeScene({isReadOnly: () => readOnly})
      const before = {...scene}
      const promise = controller.captureStill({cameraKey: 'Cam 2'})
      if (phase === 'active') controller.notifySceneReady()
      readOnly = true
      controller.cancel()
      expect(scene).toEqual(before)
      if (phase === 'active') expect(tasks[0]?.abortCalls).toBe(1)
      controller.notifySceneReady()
      await expect(promise).rejects.toMatchObject({code: 'JOB_CANCELLED'})

      readOnly = false
      const next = controller.captureStill()
      controller.notifySceneReady()
      tasks.at(-1)!.resolve(fakeStillResult())
      await expect(next).resolves.toMatchObject({mimeType: 'image/png'})
    },
  )

  test('cancelling a pending Agent preview restores the viewer before rendering', async () => {
    const {registry, runtime, controller, scene} = makeScene()
    const before = {...scene}
    const jobId = await startCommand(registry, 'exports.captureStill', {
      cameraId: 'camera:Cam 2',
    })
    runtime.jobs.cancel(jobId)

    expect(scene).toEqual(before)
    controller.notifySceneReady()
    expect(tasks).toHaveLength(0)
  })
})

describe('注册元数据与命令面', () => {
  test('导出命令都是 job/session/undoable:none/cancelable', () => {
    const {registry} = makeScene()
    const described = new Map(
      registry.describe().commands.map((command) => [command.name, command]),
    )
    for (const name of [
      'exports.captureFrame',
      'exports.captureStill',
      'exports.startVideo',
    ]) {
      expect(described.get(name)).toMatchObject({
        kind: 'job',
        stateDomain: 'session',
        undoable: 'none',
        completion: 'loaded',
        cancelable: true,
        acceptsExpectedRevision: false,
      })
      expect(described.get(name)!.jobResultSchema!.required).toEqual(
        expect.arrayContaining(['fileId', 'fileName', 'mimeType', 'size']),
      )
    }
    for (const name of [
      'exports.updateCaptureTask',
      'exports.orbitCaptureTask',
      'exports.panCaptureTask',
      'exports.dollyCaptureTask',
    ]) {
      expect(described.get(name)).toMatchObject({
        kind: 'mutation',
        stateDomain: 'session',
        undoable: 'none',
        acceptsExpectedRevision: false,
      })
    }
  })

  test('参数校验在起任务前拒绝 fps/output/transparent', async () => {
    const {registry} = makeScene()
    await expect(
      startCommand(registry, 'exports.startVideo', {fps: 0}),
    ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
    await expect(
      startCommand(registry, 'exports.captureStill', {
        output: {width: -1, height: 10},
      }),
    ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
    await expect(
      startCommand(registry, 'exports.startVideo', {
        background: 'transparent',
      }),
    ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
    expect(tasks).toHaveLength(0)
  })
})

describe('静帧导出', () => {
  test('返回 jobId;精确 timeMs/output 透传;结果保持 PNG 元数据', async () => {
    const {registry, runtime, controller, scene} = makeScene()
    const jobId = await startCommand(registry, 'exports.captureStill', {
      cameraId: 'camera:Cam 2',
      renderMode: 'clay',
      output: {width: 800, height: 600},
      clayColor: '#ABC',
      timeMs: 500,
    })
    expect(runtime.jobs.get(jobId)).toMatchObject({
      kind: 'exports.captureStill',
      state: 'running',
      progress: 0,
      phase: 'accepted',
      cancelable: true,
    })
    expect(scene.activeCameraKey).toBe('Cam 2')
    expect(scene.shotView).toBe(true)
    controller.notifySceneReady()
    expect(tasks).toHaveLength(1)
    expect(tasks[0]!.args).toMatchObject({
      timeMs: 500,
      options: {
        width: 800,
        height: 600,
        renderMode: 'clay',
        clayColor: '#AABBCC',
        background: 'neutral',
      },
    })
    tasks[0]!.resolve(fakeStillResult())
    const snapshot = await settleJob(runtime, jobId)
    expect(snapshot.state).toBe('succeeded')
    expect(snapshot.phase).toBe('loaded')
    expect(snapshot.progress).toBe(1)
    expect(snapshot.result).toMatchObject({
      mimeType: 'image/png',
      width: 800,
      height: 600,
      renderMode: 'clay',
      timeMs: 500,
    })
    expect(scene.shotView).toBe(false)
    expect(scene.exporting).toBe(false)
    expect(scene.lockedCamera).toBe(null)
  })
})

describe('视频导出', () => {
  test('缺省使用当前相机/完整 sequence/当前 canvas/30fps', async () => {
    const {registry, runtime, controller, sheet} = makeScene()
    const lengthMs = val(sheet.sequence.pointer.length) * 1000
    const jobId = await startCommand(registry, 'exports.startVideo')
    controller.notifySceneReady()
    expect(tasks[0]!.args).toMatchObject({
      range: {startMs: 0, endMs: lengthMs},
      fps: 30,
      options: {width: 1920, height: 1080, renderMode: 'styled'},
    })
    tasks[0]!.resolve(fakeVideoResult())
    expect((await settleJob(runtime, jobId)).state).toBe('succeeded')
  })

  test('range/fps/aspect/output/renderMode 透传;进度写入 job', async () => {
    const {registry, runtime, controller} = makeScene()
    const jobId = await startCommand(registry, 'exports.startVideo', {
      range: {startMs: 100, endMs: 1100},
      fps: 24,
      aspectRatio: '9:16',
      renderMode: 'clay',
      background: 'scene',
    })
    controller.notifySceneReady()
    expect(tasks[0]!.args).toMatchObject({
      range: {startMs: 100, endMs: 1100},
      fps: 24,
      options: {
        width: 608,
        height: 1080,
        renderMode: 'clay',
        background: 'scene',
      },
    })
    ;(tasks[0]!.args.onProgress as (p: number) => void)(0.5)
    expect(runtime.jobs.get(jobId).progress).toBe(0.5)
    tasks[0]!.resolve(fakeVideoResult())
    expect((await settleJob(runtime, jobId)).state).toBe('succeeded')
  })

  test('range 超出 sequence 长度在起任务前拒绝', async () => {
    const {registry, sheet} = makeScene()
    const lengthMs = val(sheet.sequence.pointer.length) * 1000
    await expect(
      startCommand(registry, 'exports.startVideo', {
        range: {startMs: 0, endMs: lengthMs + 1},
      }),
    ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
    expect(tasks).toHaveLength(0)
  })

  test('UI sink 路径保持旧 Promise 语义(resolve undefined)', async () => {
    const {controller, scene} = makeScene()
    scene.shotView = true
    const sink: ExportSink = {
      id: 'fake',
      label: 'fake',
      description: 'fake',
      available: () => true,
      start: async () => {},
      write: async () => {},
      finish: async () => {},
      abort: async () => {},
    }
    const promise = controller.startVideo({sink})
    tasks[0]!.resolve(fakeVideoResult())
    await expect(promise).resolves.toBeUndefined()
  })
})

describe('结构化错误与并发', () => {
  test('无活动相机 → INVALID_STATE', async () => {
    const {registry, scene} = makeScene()
    scene.cameras = []
    scene.activeCameraKey = null
    await expect(
      startCommand(registry, 'exports.captureStill'),
    ).rejects.toMatchObject({code: 'INVALID_STATE'})
  })

  test('cameraId 类型/不存在 → INVALID_ID_KIND / OBJECT_NOT_FOUND', async () => {
    const {registry} = makeScene()
    await expect(
      startCommand(registry, 'exports.startVideo', {cameraId: 'model:X'}),
    ).rejects.toMatchObject({code: 'INVALID_ID_KIND'})
    await expect(
      startCommand(registry, 'exports.startVideo', {cameraId: 'camera:Nope'}),
    ).rejects.toMatchObject({code: 'OBJECT_NOT_FOUND'})
  })

  test('控制器未注册 → SCENE_UNAVAILABLE', async () => {
    const {registry} = makeScene({withController: false})
    await expect(
      startCommand(registry, 'exports.captureStill'),
    ).rejects.toMatchObject({code: 'SCENE_UNAVAILABLE'})
  })

  test('场景 controller 在但 render context 缺失 → 任务 INVALID_STATE', async () => {
    const {registry, runtime, controller} = makeScene({withContext: false})
    const jobId = await startCommand(registry, 'exports.captureStill')
    controller.notifySceneReady()
    const snapshot = await settleJob(runtime, jobId)
    expect(snapshot.state).toBe('failed')
    expect(snapshot.error!.code).toBe('INVALID_STATE')
  })

  test('已有导出进行中 → INVALID_STATE', async () => {
    const {registry, controller} = makeScene()
    await startCommand(registry, 'exports.captureStill')
    await expect(
      startCommand(registry, 'exports.startVideo'),
    ).rejects.toMatchObject({code: 'INVALID_STATE'})
    controller.notifySceneReady()
    tasks[0]!.resolve(fakeStillResult())
  })

  test('编码能力缺失 → failed/CAPABILITY_UNAVAILABLE', async () => {
    const {registry, runtime, controller} = makeScene()
    const jobId = await startCommand(registry, 'exports.startVideo')
    controller.notifySceneReady()
    tasks[0]!.reject(
      new RuntimeAgentApiError('CAPABILITY_UNAVAILABLE', '不支持的编码'),
    )
    const snapshot = await settleJob(runtime, jobId)
    expect(snapshot.state).toBe('failed')
    expect(snapshot.error!.code).toBe('CAPABILITY_UNAVAILABLE')
  })
})

describe('取消与 dispose', () => {
  test('jobs.cancel 中止句柄并进入 cancelled', async () => {
    const {registry, runtime, controller, scene} = makeScene()
    const jobId = await startCommand(registry, 'exports.startVideo')
    controller.notifySceneReady()
    await registry.execute('jobs.cancel', {jobId}, ctx())
    expect(tasks[0]!.abortCalls).toBe(1)
    const snapshot = await settleJob(runtime, jobId)
    expect(snapshot.state).toBe('cancelled')
    expect(scene.exporting).toBe(false)
    expect(scene.shotView).toBe(false)
  })

  test('dispose 先 abort + restoreNow,任务以 API_DISPOSED 结束', async () => {
    const {registry, runtime, controller, scene} = makeScene()
    const jobId = await startCommand(registry, 'exports.startVideo')
    controller.notifySceneReady()
    expect(runtime.jobs.get(jobId).state).toBe('running')
    controller.dispose()
    expect(tasks.at(-1)!.abortCalls).toBe(1)
    expect(tasks.at(-1)!.restoreCalls).toBeGreaterThanOrEqual(1)
    expect(scene.exporting).toBe(false)
    const snapshot = await settleJob(runtime, jobId)
    expect(snapshot.state).toBe('failed')
    expect(snapshot.error!.code).toBe('API_DISPOSED')
  })
})
