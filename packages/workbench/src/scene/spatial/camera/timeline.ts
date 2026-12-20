import {SpatialError, scopedBudget, remainingMs} from '../types'
import type {SpatialIndex} from '../types'
import {obstaclesWithin} from './placement'
import {cameraView, requireInput} from './projection'
import type {SpatialCamera} from './projection'
import {checkCancellation, visibility} from './visibility'
import type {VisibilityOptions} from './visibility'

type Sample = {index: SpatialIndex; camera: SpatialCamera}

export type CameraTimelineOptions = VisibilityOptions & {
  start: number
  end: number
  step: number
  subjectIds: readonly string[]
  sample: (
    time: number,
    signal: AbortSignal | undefined,
  ) => Sample | Promise<Sample>
  maxSamples?: number
  timeoutMs?: number
  onProgress?: (progress: {
    completed: number
    total: number
    time: number
  }) => void
  occlusionThreshold?: number
  obstacleDistance?: number
}

type Kind = 'out-of-frame' | 'occluded' | 'cropped' | 'obstacle'
type Interval = {
  objectId: string
  kind: Kind
  start: number
  end: number
  samples: number
}

async function waitForSample(
  time: number,
  sample: CameraTimelineOptions['sample'],
  signal: AbortSignal | undefined,
  remaining: number,
) {
  const controller = new AbortController()
  let timeout: ReturnType<typeof setTimeout> | undefined
  let onAbort: (() => void) | undefined
  const guard = new Promise<never>((_, reject) => {
    const stop = (error: SpatialError) => {
      reject(error)
      controller.abort(error)
    }
    onAbort = () => stop(new SpatialError('ABORTED', '计算已取消'))
    signal?.addEventListener('abort', onAbort, {once: true})
    timeout = setTimeout(
      () => stop(new SpatialError('BUDGET_EXCEEDED', '摄影机分析时间超限')),
      remaining,
    )
  })
  try {
    return await Promise.race([guard, sample(time, controller.signal)])
  } finally {
    clearTimeout(timeout)
    if (onAbort) signal?.removeEventListener('abort', onAbort)
  }
}

export async function analyzeCameraTimeline(options: CameraTimelineOptions) {
  const {
    start,
    end,
    step,
    subjectIds,
    sample,
    maxSamples = 240,
    timeoutMs = 30_000,
    signal,
    onProgress,
    occlusionThreshold = 0.25,
    obstacleDistance = 0.25,
  } = options
  requireInput(
    [start, end, step, timeoutMs, occlusionThreshold, obstacleDistance].every(
      Number.isFinite,
    ) &&
      step > 0 &&
      end >= start &&
      Number.isSafeInteger(maxSamples) &&
      maxSamples > 0 &&
      maxSamples <= 10000 &&
      timeoutMs > 0 &&
      timeoutMs <= 2_147_483_647 &&
      occlusionThreshold >= 0 &&
      occlusionThreshold <= 1 &&
      obstacleDistance >= 0 &&
      subjectIds.length > 0,
    '摄影机时间范围参数无效',
  )
  const intervals: Interval[] = []
  const active = new Map<string, Interval>()
  const idSet = new Set(subjectIds)
  const ids = [...idSet]
  const extrema = new Map(
    ids.map((objectId) => [
      objectId,
      {objectId, maximumOcclusion: null as number | null, minimumCoverage: 1},
    ]),
  )
  const steps = (end - start) / step
  const rounded = Math.round(steps)
  const total =
    start === end
      ? 1
      : Math.max(
          1,
          Math.abs(steps - rounded) <= Number.EPSILON * Math.max(1, steps) * 4
            ? rounded
            : Math.ceil(steps),
        ) + 1
  if (total > maxSamples)
    throw new SpatialError('BUDGET_EXCEEDED', '摄影机采样次数超限')
  requireInput(total < 3 || start + step > start, '采样步长小于时间坐标精度')
  options = scopedBudget(options)
  const deadline = performance.now() + Math.min(timeoutMs, remainingMs(options))
  const checkBudget = () => {
    checkCancellation(signal)
    const remaining = deadline - performance.now()
    if (remaining <= 0)
      throw new SpatialError('BUDGET_EXCEEDED', '摄影机分析时间超限')
    return remaining
  }
  for (let i = 0; i < total; i++) {
    const time = i === total - 1 ? end : start + i * step
    const remaining = checkBudget()
    const {camera, index} = await waitForSample(time, sample, signal, remaining)
    checkBudget()
    const view = cameraView(camera)
    const subjects = ids.map((id) => index.get(id))
    const result = visibility(camera, view, index.objects, subjects, options)
    const found = new Set<string>()
    const note = (objectId: string, kind: Kind) => {
      const key = JSON.stringify([objectId, kind])
      found.add(key)
      const interval = active.get(key)
      if (interval) {
        interval.end = time
        interval.samples++
      } else {
        const next = {objectId, kind, start: time, end: time, samples: 1}
        active.set(key, next)
        intervals.push(next)
      }
    }
    for (const subject of result.subjects) {
      if (subject.screenBounds === null) note(subject.objectId, 'out-of-frame')
      if (Object.values(subject.cropped).some(Boolean))
        note(subject.objectId, 'cropped')
      if (subject.occlusion !== null && subject.occlusion > occlusionThreshold)
        note(subject.objectId, 'occluded')
      const record = extrema.get(subject.objectId)!
      record.minimumCoverage = Math.min(
        record.minimumCoverage,
        subject.coverage,
      )
      if (subject.occlusion !== null)
        record.maximumOcclusion = Math.max(
          record.maximumOcclusion ?? 0,
          subject.occlusion,
        )
    }
    for (const obstacle of obstaclesWithin(
      index,
      view.position,
      obstacleDistance,
      idSet,
      options,
    )) {
      note(obstacle.objectId, 'obstacle')
    }
    for (const key of active.keys()) {
      if (!found.has(key)) active.delete(key)
    }
    checkBudget()
    onProgress?.({completed: i + 1, total, time})
    checkCancellation(signal)
  }
  return {
    start,
    end,
    samples: total,
    intervals,
    firstOutOfFrame:
      intervals.find((entry) => entry.kind === 'out-of-frame')?.start ?? null,
    subjects: [...extrema.values()],
  }
}
