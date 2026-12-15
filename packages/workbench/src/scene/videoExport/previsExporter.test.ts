/**
 * 导出核心编排契约:frameloop 协调、取消即时清理、提前停止时长、
 * 静帧时间 clamp。像素/编码细节由 sceneCapture / videoEncoding 单测覆盖,
 * 这里把两端替换为可观察的假实现。
 */
type MockState = {
  beginThrows: boolean
  restoreCalls: number
  rendererDisposeCalls: number
  writerAbortCalls: number
  addFrameCalls: number
  encoded: {
    data: Uint8Array
    mimeType: string
    codec: string
    encoding: 'webcodecs' | 'mediarecorder'
  }
}

const mockState: MockState = {
  beginThrows: false,
  restoreCalls: 0,
  rendererDisposeCalls: 0,
  writerAbortCalls: 0,
  addFrameCalls: 0,
  encoded: {
    data: new Uint8Array([1, 2, 3]),
    mimeType: 'video/mp4',
    codec: 'avc1.640028',
    encoding: 'webcodecs',
  },
}

const tick = jest.fn()
const draw = jest.fn()
const exact = jest.fn(
  async (
    _scene: Scene,
    _frame: number,
    _signal?: AbortSignal,
    _onlyKey?: string,
  ) => {},
)
jest.doMock('../modeling/output', () => ({ensureExactGeometry: exact}))

jest.doMock('@dreamerbird/core', () => ({
  val: (value: unknown) => value,
  getCoreTicker: () => ({tick}),
  privateAPI: () => ({subUnitsPerUnit: 24}),
}))
jest.doMock('./sceneCapture', () => ({
  beginExportSceneState: jest.fn(() => {
    if (mockState.beginThrows) throw new Error('scene setup failed')
    return () => {
      mockState.restoreCalls += 1
    }
  }),
  ExportFrameRenderer: class {
    render(scene: Scene) {
      draw(scene)
      return new Uint8Array(4)
    }
    dispose() {
      mockState.rendererDisposeCalls += 1
    }
  },
  encodePng: async () => new Blob(['png-bytes'], {type: 'image/png'}),
}))
jest.doMock('./videoEncoding', () => ({
  WebCodecsH264Writer: class {
    static async create() {
      return {
        addFrame: async () => {
          mockState.addFrameCalls += 1
        },
        finish: async () => mockState.encoded,
        abort: () => {
          mockState.writerAbortCalls += 1
        },
      }
    }
  },
  MediaRecorderVideoWriter: class {
    static async create() {
      return null
    }
  },
}))

const {startStillExport, startVideoExport, withExactFrame} =
  require('./previsExporter') as typeof PrevisExporter

import type * as PrevisExporter from './previsExporter'
import type {ExportRenderContext, FrameloopMode} from './exportRenderContext'
import {
  AnimationClip,
  Bone,
  Group,
  PerspectiveCamera,
  Scene,
  VectorKeyframeTrack,
} from 'three'
import {Ticker, val as readPointer} from '@dreamerbird/dataverse'
import {DefaultPlaybackController} from '@dreamerbird/workbench/integration-tests/sceneCoreFixtures'
import {
  applyAnimationStripFrame,
  createStripSampler,
} from '../animationStrips/sampler'
import {
  getAnimationStripSnapshot,
  registerAnimationStripExport,
} from '../animationStrips/exportSession'
import type {AnimationTrackState} from '../animationStrips/model'
import {getExportAnimationTime} from './exportAnimationClock'

function makeSequence(lengthSeconds = 2) {
  return {
    position: 0.5,
    pointer: {length: lengthSeconds, playing: false},
    pause: jest.fn(),
    play: jest.fn(async () => true),
  }
}

function makeContext(frameloop: FrameloopMode = 'demand') {
  const setFrameloop = jest.fn((mode: FrameloopMode) => {
    frameloop = mode
  })
  const invalidate = jest.fn()
  const advance = jest.fn()
  const context: ExportRenderContext = {
    renderer: {} as never,
    scene: new Scene(),
    getCamera: () => ({}) as never,
    getCanvasSize: () => ({width: 640, height: 360}),
    getFrameloop: () => frameloop,
    setFrameloop,
    advance,
    invalidate,
  }
  return {context, setFrameloop, invalidate, advance}
}

function makeSink() {
  return {
    id: 'mock',
    label: 'mock',
    description: 'mock',
    available: () => true,
    start: jest.fn(async () => {}),
    write: jest.fn(async () => {}),
    finish: jest.fn(async () => {}),
    abort: jest.fn(async () => {}),
  }
}

beforeEach(() => {
  mockState.beginThrows = false
  mockState.restoreCalls = 0
  mockState.rendererDisposeCalls = 0
  mockState.writerAbortCalls = 0
  mockState.addFrameCalls = 0
  tick.mockClear()
  draw.mockReset()
  exact.mockReset().mockResolvedValue(undefined)
})

describe('startVideoExport', () => {
  test('paused seek, normal playback and video export sample the same bone pose', async () => {
    const controller = new DefaultPlaybackController()
    const ticker = new Ticker()
    ticker.tick(0)
    const sequence = {
      get position() {
        return controller.getCurrentPosition()
      },
      set position(value: number) {
        controller.gotoPosition(value)
      },
      get pointer() {
        return {
          length: 5,
          playing: readPointer(controller.statePointer.playing),
        }
      },
      pause: () => controller.pause(),
      play: () => controller.play(1, [0, 5], 1, 'normal', ticker),
    }
    const object = {sheet: {sequence}} as never
    const model = new Group()
    const hip = new Bone()
    hip.name = 'Hip'
    model.add(hip)
    const clip = new AnimationClip('Walk', 4, [
      new VectorKeyframeTrack('Hip.position', [0, 4], [0, 0, 0, 4, 8, 12]),
    ])
    const state: AnimationTrackState = {
      kind: 'tracks',
      document: {
        version: 1,
        tracks: [
          {
            id: 'track',
            strips: [
              {
                id: 'walk',
                assetId: 'walk-asset',
                startMs: 1000,
                sourceInMs: 500,
                sourceOutMs: 3500,
              },
            ],
          },
        ],
      },
    }
    const clips = new Map([['walk-asset', clip]])
    const sampler = createStripSampler(model)
    const frame = (
      input: {
        state: AnimationTrackState
        clips: ReadonlyMap<string, AnimationClip>
      } = {state, clips},
    ) => {
      applyAnimationStripFrame(
        sampler,
        input.state,
        (id) => input.clips.get(id),
        sequence.position * 1000,
        () => {},
      )
      return hip.position.toArray()
    }
    const prepare = jest.fn(async () => ({state, clips}))
    const unregister = registerAnimationStripExport(object, prepare)
    try {
      sequence.position = 2.5
      const sought = frame()
      expect(sought).toEqual([2, 4, 6])
      sequence.position = 0
      let playing: Promise<boolean> | undefined
      ticker.onThisOrNextTick(() => {
        playing = sequence.play()
      })
      ticker.tick(0)
      ticker.tick(1500)
      expect(frame()).toEqual([1, 2, 3])
      ticker.tick(2500)
      expect(readPointer(controller.statePointer.playing)).toBe(true)
      expect(frame()).toEqual(sought)
      sequence.pause()
      await playing

      const {context, advance} = makeContext()
      const exported: number[][] = []
      advance.mockImplementation(() => {
        const snapshot = getAnimationStripSnapshot(object)
        expect(snapshot).toBeDefined()
        exported.push(frame(snapshot))
      })
      await startVideoExport({
        context,
        sequence: sequence as never,
        camera: new PerspectiveCamera(),
        options: {
          width: 640,
          height: 360,
          renderMode: 'styled',
          clayColor: '#D8D8D8',
          background: 'neutral',
        },
        range: {startMs: 2500, endMs: 2533},
        fps: 30,
      }).done
      expect(prepare).toHaveBeenCalledWith(2500, 2500, expect.anything())
      expect(exported).toEqual([sought])
      expect(getAnimationStripSnapshot(object)).toBeUndefined()
    } finally {
      controller.pause()
      unregister()
      sampler.dispose()
    }
  })

  test('导出期切到 frameloop=never,完成后恢复并还原播放头', async () => {
    const sequence = makeSequence()
    const {context, setFrameloop, invalidate, advance} = makeContext()

    const result = await startVideoExport({
      context,
      sequence: sequence as never,
      camera: new PerspectiveCamera(),
      options: {
        width: 640,
        height: 360,
        renderMode: 'clay',
        clayColor: '#D8D8D8',
        background: 'neutral',
      },
      range: {startMs: 0, endMs: 100},
      fps: 30,
    }).done

    expect(setFrameloop.mock.calls.map((c) => c[0])).toEqual([
      'never',
      'demand',
    ])
    expect(invalidate).toHaveBeenCalled()
    expect(advance).toHaveBeenCalledTimes(3)
    expect(sequence.position).toBe(0.5)
    expect(mockState.restoreCalls).toBe(1)
    expect(mockState.rendererDisposeCalls).toBe(1)
    expect(result.durationMs).toBe(100)
    expect(result.encoding).toBe('webcodecs')
  })

  test('jobs.cancel 立刻恢复 frameloop/场景,且不产出部分文件', async () => {
    const sequence = makeSequence()
    const {context, setFrameloop} = makeContext()
    const sink = makeSink()
    const handleRef: {
      current?: ReturnType<typeof startVideoExport>
    } = {}

    const task = startVideoExport({
      context,
      sequence: sequence as never,
      camera: new PerspectiveCamera(),
      options: {
        width: 640,
        height: 360,
        renderMode: 'clay',
        clayColor: '#D8D8D8',
        background: 'neutral',
      },
      range: {startMs: 0, endMs: 10_000},
      fps: 30,
      sink: sink as never,
      onProgress: (progress) => {
        if (progress > 0) handleRef.current?.abort()
      },
    })
    handleRef.current = task

    await expect(task.done).rejects.toMatchObject({code: 'JOB_CANCELLED'})
    expect(setFrameloop.mock.calls.map((c) => c[0])).toEqual([
      'never',
      'demand',
    ])
    expect(mockState.restoreCalls).toBe(1)
    expect(mockState.writerAbortCalls).toBe(1)
    expect(mockState.rendererDisposeCalls).toBe(1)
    expect(sequence.position).toBe(0.5)
    expect(sink.write).not.toHaveBeenCalled()
    expect(sink.finish).not.toHaveBeenCalled()
    expect(sink.abort).toHaveBeenCalled()
  })

  test('提前停止时 durationMs 报告实际编码帧时长', async () => {
    const sequence = makeSequence()
    const {context} = makeContext()
    const handleRef: {
      current?: ReturnType<typeof startVideoExport>
    } = {}

    const task = startVideoExport({
      context,
      sequence: sequence as never,
      camera: new PerspectiveCamera(),
      options: {
        width: 640,
        height: 360,
        renderMode: 'clay',
        clayColor: '#D8D8D8',
        background: 'neutral',
      },
      range: {startMs: 0, endMs: 10_000},
      fps: 30,
      onProgress: (progress) => {
        if (progress > 0) handleRef.current?.finishEarly()
      },
    })
    handleRef.current = task

    const result = await task.done
    expect(mockState.addFrameCalls).toBe(1)
    expect(result.durationMs).toBe(33)
    expect(result.range).toEqual({startMs: 0, endMs: 10_000})
  })

  test('成功完成时 finish sink,不能在收尾阶段 abort 掉成品', async () => {
    const sequence = makeSequence()
    const {context} = makeContext()
    const sink = makeSink()

    await startVideoExport({
      context,
      sequence: sequence as never,
      camera: new PerspectiveCamera(),
      options: {
        width: 640,
        height: 360,
        renderMode: 'clay',
        clayColor: '#D8D8D8',
        background: 'neutral',
      },
      range: {startMs: 0, endMs: 100},
      fps: 30,
      sink: sink as never,
    }).done

    expect(sink.start).toHaveBeenCalledTimes(1)
    expect(sink.write).toHaveBeenCalledTimes(1)
    expect(sink.finish).toHaveBeenCalledTimes(1)
    expect(sink.abort).not.toHaveBeenCalled()
  })

  test('场景临时状态建立失败时恢复 sequence 与 frameloop', async () => {
    mockState.beginThrows = true
    const sequence = makeSequence()
    const {context, setFrameloop} = makeContext()

    await expect(
      startVideoExport({
        context,
        sequence: sequence as never,
        camera: new PerspectiveCamera(),
        options: {
          width: 640,
          height: 360,
          renderMode: 'clay',
          clayColor: '#D8D8D8',
          background: 'neutral',
        },
        range: {startMs: 0, endMs: 100},
        fps: 30,
      }).done,
    ).rejects.toThrow('scene setup failed')

    expect(sequence.position).toBe(0.5)
    expect(setFrameloop.mock.calls.map((c) => c[0])).toEqual([
      'never',
      'demand',
    ])
    expect(mockState.addFrameCalls).toBe(0)
  })
})

describe('startStillExport', () => {
  test('samples the explicit time on the capture context while the viewer keeps its playback state', async () => {
    const sequence = makeSequence()
    const viewerSequence = makeSequence()
    viewerSequence.position = 1.5
    const {context, advance} = makeContext()
    const viewer = makeContext('always')
    const sampledPositions: number[] = []
    advance.mockImplementation(() => {
      sampledPositions.push(sequence.position)
      expect(viewer.context.getFrameloop()).toBe('always')
      expect(viewerSequence.position).toBe(1.5)
    })

    const result = await startStillExport({
      context: {...context, isolated: true},
      sequence: sequence as never,
      camera: new PerspectiveCamera(),
      options: {
        width: 320,
        height: 180,
        renderMode: 'styled',
        clayColor: '#D8D8D8',
        background: 'scene',
      },
      timeMs: 731,
    }).done

    expect(sampledPositions).toEqual([0.731])
    expect(result).toMatchObject({timeMs: 731, mimeType: 'image/png'})
    expect(sequence.position).toBe(0.5)
    expect(viewerSequence.position).toBe(1.5)
    expect(viewerSequence.pause).not.toHaveBeenCalled()
    expect(viewer.setFrameloop).not.toHaveBeenCalled()
    expect(viewer.advance).not.toHaveBeenCalled()
  })

  test('cancellation during the seek restores state without advancing the renderer afterward', async () => {
    const sequence = makeSequence()
    const {context, advance} = makeContext()
    tick.mockImplementationOnce(() => task.abort())
    const task = startStillExport({
      context,
      sequence: sequence as never,
      camera: new PerspectiveCamera(),
      options: {
        width: 320,
        height: 180,
        renderMode: 'styled',
        clayColor: '#D8D8D8',
        background: 'scene',
      },
      timeMs: 731,
    })

    await expect(task.done).rejects.toMatchObject({code: 'JOB_CANCELLED'})
    expect(sequence.position).toBe(0.5)
    expect(advance).not.toHaveBeenCalled()
  })

  test('时间 clamp、frameloop 恢复与 PNG 元数据', async () => {
    const sequence = makeSequence(2)
    const {context, setFrameloop} = makeContext()

    const result = await startStillExport({
      context,
      sequence: sequence as never,
      camera: new PerspectiveCamera(),
      options: {
        width: 320,
        height: 180,
        renderMode: 'clay',
        clayColor: '#D8D8D8',
        background: 'neutral',
      },
      timeMs: 99_999,
    }).done

    expect(result.timeMs).toBe(2000)
    expect(result.width).toBe(320)
    expect(result.height).toBe(180)
    expect(result.mimeType).toBe('image/png')
    expect(result.renderMode).toBe('clay')
    expect(setFrameloop.mock.calls.map((c) => c[0])).toEqual([
      'never',
      'demand',
    ])
    expect(sequence.position).toBe(0.5)
    expect(mockState.restoreCalls).toBe(1)
    expect(mockState.rendererDisposeCalls).toBe(1)
  })
})

describe('exact geometry at capture time', () => {
  const options = {
    width: 320,
    height: 180,
    renderMode: 'styled',
    clayColor: '#D8D8D8',
    background: 'scene',
  } as const

  test('cancels during a pending shared load and permits an immediate retry', async () => {
    const {context} = makeContext()
    const sequence = makeSequence()
    const object = {sheet: {sequence}} as never
    const snapshot = {state: {kind: 'legacy' as const}, clips: new Map()}
    let finish!: () => void
    const pending = new Promise<void>((resolve) => {
      finish = resolve
    })
    const unregister = registerAnimationStripExport(object, async () => {
      await pending
      return snapshot
    })
    const args = {
      context,
      sequence: sequence as never,
      camera: new PerspectiveCamera(),
      options,
      timeMs: 1100,
    }
    try {
      const task = startStillExport(args)
      task.abort()
      await expect(task.done).rejects.toMatchObject({code: 'JOB_CANCELLED'})
      expect(sequence.pause).not.toHaveBeenCalled()
      expect(getAnimationStripSnapshot(object)).toBeUndefined()
      unregister()
      await startStillExport(args).done
    } finally {
      unregister()
      finish()
      await pending
    }
    expect(draw).toHaveBeenCalledTimes(1)
    expect(getAnimationStripSnapshot(object)).toBeUndefined()
  })

  test.each(['abort', 'failure'])(
    'releases active animation snapshots and resumes playback after %s',
    async (outcome) => {
      const {context} = makeContext('always')
      const sequence = makeSequence()
      sequence.pointer.playing = true
      const object = {sheet: {sequence}} as never
      const snapshot = {state: {kind: 'legacy' as const}, clips: new Map()}
      const unregister = registerAnimationStripExport(
        object,
        async () => snapshot,
      )
      const controller = new AbortController()
      try {
        draw.mockImplementationOnce(() => {
          expect(getAnimationStripSnapshot(object)).toBe(snapshot)
          expect(getExportAnimationTime()).toBe(1.25)
          if (outcome === 'failure') throw new Error('failed to render')
        })
        const task = startVideoExport({
          context,
          sequence: sequence as never,
          camera: new PerspectiveCamera(),
          options,
          range: {startMs: 1250, endMs: 1750},
          fps: 4,
          signal: controller.signal,
          onProgress(progress) {
            if (progress > 0) controller.abort()
          },
        })
        if (outcome === 'abort')
          await expect(task.done).rejects.toMatchObject({code: 'JOB_CANCELLED'})
        else await expect(task.done).rejects.toThrow('failed to render')
        expect(draw).toHaveBeenCalledTimes(1)
        expect(getAnimationStripSnapshot(object)).toBeUndefined()
        expect(getExportAnimationTime()).toBeNull()
        expect(sequence.play).toHaveBeenCalledTimes(1)
        expect(sequence.position).toBe(0.5)
        expect(context.getFrameloop()).toBe('always')
      } finally {
        unregister()
      }
    },
  )

  test('a seek during geometry evaluation prevents capture and restores the original time', async () => {
    const {context} = makeContext()
    const sequence = makeSequence()
    const capture = jest.fn()
    exact.mockImplementationOnce(async () => {
      sequence.position = 1.5
    })
    await expect(
      withExactFrame(context, sequence as never, 200, 5, undefined, capture),
    ).rejects.toMatchObject({code: 'INVALID_STATE', details: {frame: 5}})
    expect(capture).not.toHaveBeenCalled()
    expect(sequence.position).toBe(0.5)
  })

  test('48 slow frames are applied in order after one advance each, then the editor mesh is restored', async () => {
    const {context, advance} = makeContext()
    const sequence = makeSequence()
    sequence.pointer.playing = true
    const model = new Group()
    context.scene.add(model)
    const drawn: number[] = []
    draw.mockImplementation(() => drawn.push(model.matrixWorld.elements[12]!))
    exact.mockImplementation(async (scene, frame, signal) => {
      expect(scene).toBe(context.scene)
      expect(context.getFrameloop()).toBe('never')
      if (signal) {
        expect(tick).toHaveBeenCalledTimes(2 * (frame + 1))
        expect(advance).toHaveBeenCalledTimes(frame + 1)
        expect(sequence.position).toBeCloseTo(frame / 24, 3)
        expect(drawn).toHaveLength(frame)
        await new Promise((resolve) => setTimeout(resolve, 1))
        expect(advance).toHaveBeenCalledTimes(frame + 1)
        model.position.x = frame + 1
      } else {
        expect(sequence.position).toBe(0.5)
        expect(sequence.play).not.toHaveBeenCalled()
        model.position.x = -1
      }
    })
    await startVideoExport({
      context,
      sequence: sequence as never,
      camera: new PerspectiveCamera(),
      options,
      range: {startMs: 0, endMs: 2000},
      fps: 24,
    }).done
    expect(drawn).toEqual(Array.from({length: 48}, (_, i) => i + 1))
    expect(advance).toHaveBeenCalledTimes(48)
    expect(mockState.addFrameCalls).toBe(48)
    expect(model.matrixWorld.elements[12]).toBe(-1)
    expect(sequence.play).toHaveBeenCalledTimes(1)
    expect(context.getFrameloop()).toBe('demand')
  })

  test('a failed video frame never renders or finishes the sink, even if the original frame is invalid', async () => {
    const {context} = makeContext()
    const sequence = makeSequence()
    const sink = makeSink()
    exact.mockImplementation(async (_, frame, signal) => {
      if (!signal) throw new Error('invalid editor position')
      if (frame === 1) throw new Error('wall.height at frame 1')
    })
    await expect(
      startVideoExport({
        context,
        sequence: sequence as never,
        camera: new PerspectiveCamera(),
        options,
        range: {startMs: 0, endMs: 2000},
        fps: 24,
        sink,
      }).done,
    ).rejects.toThrow('wall.height at frame 1')
    expect(draw).toHaveBeenCalledTimes(1)
    expect(mockState.addFrameCalls).toBe(1)
    expect(sink.abort).toHaveBeenCalledTimes(1)
    expect(sink.finish).not.toHaveBeenCalled()
    expect(mockState.restoreCalls).toBe(1)
    expect(context.getFrameloop()).toBe('demand')
    expect(sequence.position).toBe(0.5)
  })

  test('cancel an isolated still during geometry evaluation and restore with a fresh request', async () => {
    const {context} = makeContext('always')
    const sequence = makeSequence()
    let started!: () => void
    const evaluating = new Promise<void>((resolve) => {
      started = resolve
    })
    exact.mockImplementationOnce(async (_, _frame, signal) => {
      started()
      await new Promise<void>((resolve) =>
        signal!.addEventListener('abort', () => resolve()),
      )
    })
    const task = startStillExport({
      context: {...context, isolated: true},
      sequence: sequence as never,
      camera: new PerspectiveCamera(),
      options,
      timeMs: 1000,
    })
    await evaluating
    expect(sequence.position).toBe(1)
    expect(exact.mock.calls[0]![1]).toBe(24)
    expect(draw).not.toHaveBeenCalled()
    await expect(
      withExactFrame(context, sequence as never, 200, 5, undefined, () => 1),
    ).rejects.toMatchObject({code: 'INVALID_STATE'})
    task.abort()
    expect(sequence.position).toBe(0.5)
    await expect(task.done).rejects.toMatchObject({code: 'JOB_CANCELLED'})
    expect(draw).not.toHaveBeenCalled()
    expect(context.getFrameloop()).toBe('always')
    expect(exact).toHaveBeenLastCalledWith(context.scene, 12)
  })

  test('static bake evaluates once, runs its callback with current matrices and restores after a callback error', async () => {
    const {context, advance} = makeContext()
    const sequence = makeSequence()
    exact.mockImplementation(async (scene, frame, signal) => {
      scene.position.x = signal ? frame : -1
    })
    await expect(
      withExactFrame(
        context,
        sequence as never,
        750,
        18,
        undefined,
        (scene) => {
          expect(sequence.position).toBe(0.75)
          expect(scene.matrixWorld.elements[12]).toBe(18)
          throw new Error('bake failed')
        },
        'box',
      ),
    ).rejects.toThrow('bake failed')
    expect(exact.mock.calls[0]![3]).toBe('box')
    expect(advance).toHaveBeenCalledTimes(1)
    expect(context.scene.matrixWorld.elements[12]).toBe(-1)
    expect(context.getFrameloop()).toBe('demand')
    expect(sequence.position).toBe(0.5)
  })
})
