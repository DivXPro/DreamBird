import {renderObservation} from './observation'
/**
 * Previs Capture 导出核心(2026-11-14)。
 *
 * UI 菜单与 Agent 命令共用本模块:
 *  - still:定位 sequence 精确时间 → render target 渲染 → PNG;
 *  - video:按 fps 生成帧时间 → 逐帧定位/渲染 → WebCodecs H.264 →
 *    MP4;平台缺 WebCodecs/H.264 时才显式降级 MediaRecorder。
 *
 * 整个任务用一个幂等 restore 包住:成功、异常、jobs.cancel、场景 dispose
 * 都走同一清理路径,不写 undo、不 bump revision。
 */
import {ensureExactGeometry} from '../modeling/output'
import {getCoreTicker, privateAPI, val} from '@dreamerbird/core'
import type {ISequence} from '@dreamerbird/core'
import type {PerspectiveCamera, Scene} from 'three'
import {updateCameraLens} from '../cameraLens'
import {AgentApiError} from '../agent/errors'
import type {RootMotionDiagnostic} from '../rootMotion/inspection'
import {prepareAnimationStripExport} from '../animationStrips/exportSession'
import type {ExportSink} from './sinks'
import {setExportAnimationTime} from './exportAnimationClock'
import type {ExportRenderContext, FrameloopMode} from './exportRenderContext'
import {
  beginExportSceneState,
  encodePng,
  ExportFrameRenderer,
} from './sceneCapture'
import {
  clampStillTime,
  planVideoFrames,
  type ResolvedRenderOptions,
  type StillExportResult,
  type VideoExportResult,
} from './previsTypes'
import {MediaRecorderVideoWriter, WebCodecsH264Writer} from './videoEncoding'

export type PrevisExportHandle<T> = {
  done: Promise<T>
  abort(): void
  finishEarly(): void
  /** dispose 时同步恢复临时状态;异步任务随后会自行收尾 */
  restoreNow(): void
}

type BaseArgs = {
  context: ExportRenderContext
  sequence: ISequence
  camera: PerspectiveCamera
  options: ResolvedRenderOptions
  signal?: AbortSignal
}

export type StillExportArgs = BaseArgs & {
  observe?: string
  quality?: import('./previsTypes').ObservationQuality
  timeMs: number
  onProgress?: (progress: number) => void
}

export type VideoExportArgs = BaseArgs & {
  range: {startMs: number; endMs: number}
  fps: number
  sink?: ExportSink
  onProgress?: (progress: number) => void
  onFallback?: (message: string) => void
}

function cancelled(): AgentApiError {
  return new AgentApiError('JOB_CANCELLED', '预演导出已取消')
}

function assertNotAborted(signal: AbortSignal): void {
  if (signal.aborted) throw cancelled()
}

function filenameStem(): string {
  const stamp = new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-')
  return `镜头-${stamp}`
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as {name?: unknown}).name === 'AbortError'
  )
}

function timelineFrame(sequence: ISequence, seconds: number) {
  return Math.round(seconds * privateAPI(sequence).subUnitsPerUnit)
}

const activeScenes = new WeakSet<Scene>()

// Keep the same paused sequence, animation snapshots and disabled RAF through
// the whole video. A static bake uses the same session without a renderer.
function createFrameSession(
  context: ExportRenderContext,
  sequence: ISequence,
  signal: AbortSignal,
) {
  const warnings: RootMotionDiagnostic[] = []
  let locked = false
  let restoreStrips: (() => void) | undefined
  let previous:
    | {
        position: number
        playing: boolean
        loop: FrameloopMode
      }
    | undefined
  let sought = false
  let restoration: Promise<void> | undefined

  async function begin(startMs: number, endMs: number) {
    assertNotAborted(signal)
    if (activeScenes.has(context.scene))
      throw new AgentApiError('INVALID_STATE', '已有导出任务进行中')
    activeScenes.add(context.scene)
    locked = true
    const activate = await prepareAnimationStripExport(
      sequence,
      startMs,
      endMs,
      signal,
      (items) => warnings.push(...items),
    )
    assertNotAborted(signal)
    previous = {
      position: sequence.position,
      playing: val(sequence.pointer.playing),
      loop: context.getFrameloop(),
    }
    restoreStrips = activate()
    sequence.pause()
    if (previous.loop !== 'never') context.setFrameloop('never')
  }

  async function seekFrame(
    timeMs: number,
    frame: number,
    timestampMs: number,
    onlyKey?: string,
  ) {
    assertNotAborted(signal)
    sought = true
    sequence.pause()
    sequence.position = timeMs / 1000
    const sampledPosition = sequence.position
    // Drain both waves of Theatre subscriptions before R3F evaluates links.
    getCoreTicker().tick(timestampMs)
    await Promise.resolve()
    assertNotAborted(signal)
    getCoreTicker().tick(timestampMs)
    assertNotAborted(signal)
    setExportAnimationTime(timeMs / 1000)
    context.advance(timestampMs)
    await Promise.resolve()
    assertNotAborted(signal)
    // A cutter can move in useFrame. Await the final mesh without advancing twice.
    await ensureExactGeometry(context.scene, frame, signal, onlyKey)
    assertNotAborted(signal)
    if (sequence.position !== sampledPosition)
      throw new AgentApiError(
        'INVALID_STATE',
        'Playhead changed during capture',
        {details: {frame}},
      )
    context.scene.updateMatrixWorld(true)
  }

  async function rewind() {
    if (!locked) return
    try {
      if (!previous) return
      setExportAnimationTime(null)
      restoreStrips?.()
      sequence.pause()
      sequence.position = previous.position
      if (sought) {
        // Abort can run inside a ticker callback. Let it unwind first and use
        // a fresh evaluation, independent of the cancelled export signal.
        await Promise.resolve()
        const timestamp = previous.position * 1000
        getCoreTicker().tick(timestamp)
        await Promise.resolve()
        getCoreTicker().tick(timestamp)
        try {
          await ensureExactGeometry(
            context.scene,
            timelineFrame(sequence, previous.position),
          )
          context.scene.updateMatrixWorld(true)
        } catch {
          // The editor may be parked at an invalid interpolation. Preserve
          // the original export result and let preview show that frame's error.
        }
      }
    } finally {
      activeScenes.delete(context.scene)
      if (previous) {
        if (previous.loop !== 'never') context.setFrameloop(previous.loop)
        context.invalidate()
        if (previous.playing) void sequence.play().catch(() => {})
      }
    }
  }
  return {begin, seekFrame, warnings, restore: () => (restoration ??= rewind())}
}

export async function withExactFrame<T>(
  context: ExportRenderContext,
  sequence: ISequence,
  timeMs: number,
  frame: number,
  signal: AbortSignal | undefined,
  capture: (scene: Scene) => T | Promise<T>,
  onlyKey?: string,
): Promise<T> {
  const active = signal ?? new AbortController().signal
  const session = createFrameSession(context, sequence, active)
  const onAbort = () => void session.restore()
  active.addEventListener('abort', onAbort, {once: true})
  try {
    await session.begin(timeMs, timeMs)
    await session.seekFrame(timeMs, frame, 0, onlyKey)
    assertNotAborted(active)
    const result = await capture(context.scene)
    assertNotAborted(active)
    return result
  } catch (error) {
    throw active.aborted ? cancelled() : error
  } finally {
    active.removeEventListener('abort', onAbort)
    await session.restore()
  }
}

function makeCombinedSignal(external?: AbortSignal): {
  signal: AbortSignal
  abort: () => void
  dispose: () => void
} {
  const controller = new AbortController()
  if (!external) {
    return {
      signal: controller.signal,
      abort: () => controller.abort(),
      dispose: () => {},
    }
  }
  const abort = () => controller.abort()
  if (external.aborted) abort()
  else external.addEventListener('abort', abort, {once: true})
  return {
    signal: controller.signal,
    abort: () => controller.abort(),
    dispose: () => external.removeEventListener('abort', abort),
  }
}

export function startStillExport(
  args: StillExportArgs,
): PrevisExportHandle<StillExportResult> {
  const combined = makeCombinedSignal(args.signal)
  let restoreNow = () => {}
  const session = createFrameSession(
    args.context,
    args.sequence,
    combined.signal,
  )
  let restoreScene: (() => void) | null = null
  let frameRenderer: ExportFrameRenderer | null = null
  let restored = false
  restoreNow = () => {
    if (restored) return
    restored = true
    frameRenderer?.dispose()
    frameRenderer = null
    restoreScene?.()
    void session.restore()
  }

  // jobs.cancel / 场景 dispose 触发 abort 时同步恢复场景状态;异步任务
  // 在下一次信号检查处终止,不会把部分结果交给调用方。
  const onAbort = () => restoreNow()
  combined.signal.addEventListener('abort', onAbort, {once: true})

  const done = (async (): Promise<StillExportResult> => {
    try {
      assertNotAborted(combined.signal)
      const lengthMs = Math.max(0, val(args.sequence.pointer.length) * 1000)
      const timeMs = clampStillTime(args.timeMs, lengthMs)
      await session.begin(timeMs, timeMs)
      assertNotAborted(combined.signal)
      restoreScene = beginExportSceneState(
        args.context.renderer,
        args.context.scene,
        args.camera,
        args.options,
      )
      if (!args.observe)
        frameRenderer = new ExportFrameRenderer(
          args.context.renderer,
          args.options.width,
          args.options.height,
        )
      args.onProgress?.(0)
      await session.seekFrame(
        timeMs,
        timelineFrame(args.sequence, timeMs / 1000),
        0,
      )
      assertNotAborted(combined.signal)
      args.camera.aspect = args.options.width / args.options.height
      args.camera.updateProjectionMatrix()
      updateCameraLens(args.camera)
      const {pixels, width, height} = args.observe
        ? renderObservation(
            args.context.scene,
            args.context.renderer,
            args.observe,
            args.quality,
          )
        : {
            pixels: frameRenderer!.render(args.context.scene, args.camera),
            width: args.options.width,
            height: args.options.height,
          }
      args.onProgress?.(0.5)
      const blob = await encodePng(pixels, width, height)
      assertNotAborted(combined.signal)
      args.onProgress?.(1)
      return {
        ...(session.warnings.length ? {warnings: session.warnings} : {}),
        blob,
        fileName: `${filenameStem()}.png`,
        mimeType: 'image/png',
        size: blob.size,
        width,
        height,
        renderMode: args.options.renderMode,
        timeMs,
      }
    } catch (error) {
      throw combined.signal.aborted ? cancelled() : error
    } finally {
      combined.dispose()
      combined.signal.removeEventListener('abort', onAbort)
      restoreNow()
      await session.restore()
    }
  })()
  void done.catch(() => {})

  return {
    done,
    abort: () => combined.abort(),
    finishEarly: () => {},
    restoreNow: () => combined.abort(),
  }
}

type AnyVideoWriter =
  | {kind: 'webcodecs'; writer: WebCodecsH264Writer}
  | {kind: 'mediarecorder'; writer: MediaRecorderVideoWriter}

export function startVideoExport(
  args: VideoExportArgs,
): PrevisExportHandle<VideoExportResult> {
  const combined = makeCombinedSignal(args.signal)
  let finishRequested = false
  let restoreNow = () => {}
  const session = createFrameSession(
    args.context,
    args.sequence,
    combined.signal,
  )
  let restoreScene: (() => void) | null = null
  let frameRenderer: ExportFrameRenderer | null = null
  let activeWriter: AnyVideoWriter | null = null
  let activeSink: ExportSink | undefined
  let restored = false
  restoreNow = () => {
    if (restored) return
    restored = true
    activeWriter?.writer.abort()
    activeWriter = null
    frameRenderer?.dispose()
    frameRenderer = null
    const sink = activeSink
    activeSink = undefined
    // 仅在取消/异常路径丢弃半成品;正常 finish 后 activeSink 已清空。
    void sink?.abort().catch(() => {})
    restoreScene?.()
    void session.restore()
  }

  // 取消要立即丢弃半成品并恢复材质/灯光/背景/播放头,不能等当前
  // await(编码 flush、sink 写盘)自然返回。
  const onAbort = () => restoreNow()
  combined.signal.addEventListener('abort', onAbort, {once: true})

  const done = (async (): Promise<VideoExportResult> => {
    try {
      assertNotAborted(combined.signal)
      const plan = planVideoFrames(args.range, args.fps)
      frameRenderer = new ExportFrameRenderer(
        args.context.renderer,
        args.options.width,
        args.options.height,
      )

      const webWriter = await WebCodecsH264Writer.create({
        width: args.options.width,
        height: args.options.height,
        fps: args.fps,
      })
      if (webWriter) {
        activeWriter = {kind: 'webcodecs', writer: webWriter}
      } else {
        const message =
          'WebCodecs H.264 不可用,显式降级到 MediaRecorder(实际容器以结果 mimeType 为准)'
        console.warn(`[exports.startVideo] ${message}`)
        args.onFallback?.(message)
        const mediaWriter = await MediaRecorderVideoWriter.create({
          width: args.options.width,
          height: args.options.height,
          fps: args.fps,
        })
        if (!mediaWriter) {
          throw new AgentApiError(
            'CAPABILITY_UNAVAILABLE',
            '当前浏览器既不支持 WebCodecs H.264,也不支持 MediaRecorder 视频录制',
          )
        }
        activeWriter = {kind: 'mediarecorder', writer: mediaWriter}
      }
      assertNotAborted(combined.signal)

      const mimeType =
        activeWriter.kind === 'webcodecs'
          ? 'video/mp4'
          : activeWriter.writer.mimeType
      const extension = mimeType.includes('mp4') ? 'mp4' : 'webm'
      const fileName = `${filenameStem()}.${extension}`

      // 另存为的系统文件选择器必须在用户点击的激活窗口内弹;此时
      // 尚未切 frameloop / clay,取消选择不会冻结或污染编辑视图。
      activeSink = args.sink
      if (activeSink) {
        try {
          await activeSink.start({mimeType, suggestedName: fileName})
        } catch (error) {
          if (isAbortError(error)) throw cancelled()
          throw error
        }
      }
      assertNotAborted(combined.signal)

      await session.begin(plan.timesMs[0]!, plan.timesMs[plan.frameCount - 1]!)
      assertNotAborted(combined.signal)
      restoreScene = beginExportSceneState(
        args.context.renderer,
        args.context.scene,
        args.camera,
        args.options,
      )

      args.onProgress?.(0)
      let encodedFrames = 0
      for (let frameIndex = 0; frameIndex < plan.frameCount; frameIndex++) {
        assertNotAborted(combined.signal)
        if (finishRequested && frameIndex > 0) break
        const timeMs = plan.timesMs[frameIndex]!
        await session.seekFrame(
          timeMs,
          frameIndex,
          frameIndex * (1000 / args.fps),
        )
        assertNotAborted(combined.signal)
        args.camera.aspect = args.options.width / args.options.height
        args.camera.updateProjectionMatrix()
        updateCameraLens(args.camera)
        const pixels = frameRenderer.render(args.context.scene, args.camera)
        if (activeWriter.kind === 'webcodecs') {
          await activeWriter.writer.addFrame(
            pixels,
            plan.timestampsUs[frameIndex]!,
            plan.frameDurationUs,
            frameIndex % args.fps === 0,
          )
        } else {
          await activeWriter.writer.addFrame(
            pixels,
            args.options.width,
            args.options.height,
          )
        }
        encodedFrames += 1
        args.onProgress?.(encodedFrames / plan.frameCount)
      }
      assertNotAborted(combined.signal)
      if (encodedFrames === 0) {
        throw new AgentApiError('INTERNAL_ERROR', '视频导出没有产出任何帧')
      }

      const encoded = await activeWriter.writer.finish()
      activeWriter = null
      assertNotAborted(combined.signal)
      if (activeSink) {
        await activeSink.write(encoded.data)
        assertNotAborted(combined.signal)
        await activeSink.finish()
        activeSink = undefined
      }
      const blob = new Blob([encoded.data as BlobPart], {
        type: encoded.mimeType,
      })
      args.onProgress?.(1)
      return {
        ...(session.warnings.length ? {warnings: session.warnings} : {}),
        blob,
        fileName,
        mimeType: encoded.mimeType,
        size: blob.size,
        width: args.options.width,
        height: args.options.height,
        fps: args.fps,
        // 用户提前停止时如实报告已编码帧的时长,而不是请求的完整 range
        durationMs: Math.round((encodedFrames * plan.frameDurationUs) / 1000),
        codec: encoded.codec,
        encoding: encoded.encoding,
        renderMode: args.options.renderMode,
        range: {...args.range},
      }
    } catch (error) {
      activeWriter?.writer.abort()
      activeWriter = null
      const sink = activeSink
      activeSink = undefined
      if (sink) await sink.abort().catch(() => {})
      throw combined.signal.aborted ? cancelled() : error
    } finally {
      combined.dispose()
      combined.signal.removeEventListener('abort', onAbort)
      restoreNow()
      await session.restore()
    }
  })()
  void done.catch(() => {})

  return {
    done,
    abort: () => {
      combined.abort()
    },
    finishEarly: () => {
      finishRequested = true
    },
    restoreNow: () => combined.abort(),
  }
}
