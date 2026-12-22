import {validTrackName} from '../animationStrips/trackName'
import {
  type ProgressKey,
  progressRamp,
  sampleProgress,
  validCurve,
} from './progress'
import {resolveTimelineDrag} from '../animationStrips/snap'

export type CharacterPathClip = {
  id: string
  /** 稳定路径 id(path 清单里的 characterPathId),路径改名/删除后仍能判定 */
  pathId: string
  /** 显示名快照;路径删除后仍能显示最后绑定的名字 */
  pathKey: string
  startMs: number
  endMs: number
  progressCurve: ProgressKey[]
  /** Migrated progress can cross the seam of a closed path. */
  unwrapped?: true
  orient: boolean | null
}

export type CharacterPathTimeline = {
  version: 2
  name?: string
  archivedCurve?: ProgressKey[]
  clips: CharacterPathClip[]
}

export type CharacterPathTimelineState =
  | {kind: 'empty'; document: CharacterPathTimeline; legacy?: boolean}
  | {kind: 'clips'; document: CharacterPathTimeline; legacy?: boolean}
  | {kind: 'invalid'}

export class CharacterPathClipOverlapError extends Error {
  constructor() {
    super('Path clip overlaps another clip')
    this.name = 'CharacterPathClipOverlapError'
  }
}

export class CharacterPathClipRangeError extends Error {
  constructor() {
    super('Path clip timing is outside the sequence')
    this.name = 'CharacterPathClipRangeError'
  }
}

const emptyTimeline = (): CharacterPathTimeline => ({version: 2, clips: []})

const PARSE_CACHE_LIMIT = 64
const parseCache = new Map<string, CharacterPathTimelineState>()

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isClip(value: unknown): value is CharacterPathClip {
  if (!isRecord(value)) return false
  return (
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    typeof value.pathId === 'string' &&
    value.pathId.length > 0 &&
    typeof value.pathKey === 'string' &&
    isFiniteNumber(value.startMs) &&
    value.startMs >= 0 &&
    isFiniteNumber(value.endMs) &&
    value.endMs > value.startMs &&
    (value.unwrapped === undefined || value.unwrapped === true) &&
    validCurve(value.progressCurve, value.unwrapped === true) &&
    (value.orient === undefined ||
      value.orient === null ||
      typeof value.orient === 'boolean')
  )
}

function normalizeClip(clip: CharacterPathClip): CharacterPathClip {
  return {
    ...clip,
    orient: clip.orient === undefined ? true : clip.orient,
  }
}

function overlaps(left: CharacterPathClip, right: CharacterPathClip): boolean {
  return left.startMs < right.endMs && right.startMs < left.endMs
}

function assertNoOverlap(clips: readonly CharacterPathClip[]): void {
  const sorted = [...clips].sort((left, right) => left.startMs - right.startMs)
  for (let index = 1; index < sorted.length; index++) {
    if (overlaps(sorted[index - 1]!, sorted[index]!)) {
      throw new CharacterPathClipOverlapError()
    }
  }
}

export function sortCharacterPathClips(
  clips: readonly CharacterPathClip[],
): CharacterPathClip[] {
  return [...clips].sort((left, right) => left.startMs - right.startMs)
}

/**
 * 解析路径片段。结果按原始字符串缓存,调用方不得修改返回对象。
 */
export function parseCharacterPathTimeline(
  raw: string | undefined,
): CharacterPathTimelineState {
  if (!raw?.trim()) return {kind: 'empty', document: emptyTimeline()}
  const cached = parseCache.get(raw)
  if (cached) return cached
  const state = parseCharacterPathTimelineUncached(raw)
  if (parseCache.size >= PARSE_CACHE_LIMIT) {
    const oldest = parseCache.keys().next().value
    if (oldest !== undefined) parseCache.delete(oldest)
  }
  parseCache.set(raw, state)
  return state
}

function parseCharacterPathTimelineUncached(
  raw: string,
): CharacterPathTimelineState {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return {kind: 'invalid'}
  }
  if (
    !isRecord(parsed) ||
    (parsed.version !== 1 && parsed.version !== 2) ||
    !Array.isArray(parsed.clips) ||
    (parsed.name !== undefined && !validTrackName(parsed.name)) ||
    (parsed.archivedCurve !== undefined &&
      !validCurve(parsed.archivedCurve, true))
  )
    return {kind: 'invalid'}
  const entries =
    parsed.version === 1
      ? parsed.clips.map((c) => {
          if (
            !isRecord(c) ||
            !isFiniteNumber(c.startProgress) ||
            !isFiniteNumber(c.endProgress)
          )
            return null
          const {startProgress, endProgress, ...clip} = c
          return {
            ...clip,
            progressCurve: progressRamp(startProgress, endProgress),
          }
        })
      : parsed.clips
  if (!entries.every(isClip)) return {kind: 'invalid'}
  const clips = sortCharacterPathClips(entries.map(normalizeClip))
  if (new Set(clips.map((clip) => clip.id)).size !== clips.length) {
    return {kind: 'invalid'}
  }
  try {
    assertNoOverlap(clips)
  } catch {
    return {kind: 'invalid'}
  }
  return {
    kind: clips.length ? 'clips' : 'empty',
    legacy: parsed.version === 1,
    document: {
      version: 2,
      ...(parsed.name ? {name: parsed.name} : {}),
      clips,
      archivedCurve: parsed.archivedCurve,
    },
  }
}

export function serializeCharacterPathTimeline(
  timeline: CharacterPathTimeline,
): string {
  const clips = sortCharacterPathClips(timeline.clips).map((clip) => {
    const unwrapped = clip.progressCurve.some(
      (k) => k.value < 0 || k.value > 100,
    )
    return {...clip, unwrapped: unwrapped || undefined}
  })
  return clips.length || timeline.archivedCurve
    ? JSON.stringify({...timeline, clips})
    : ''
}

export function addCharacterPathClip(
  timeline: CharacterPathTimeline,
  clip: CharacterPathClip,
): CharacterPathTimeline {
  const clips = sortCharacterPathClips([...timeline.clips, normalizeClip(clip)])
  assertNoOverlap(clips)
  return {...timeline, clips}
}

export function updateCharacterPathClip(
  timeline: CharacterPathTimeline,
  clipId: string,
  clip: CharacterPathClip,
): CharacterPathTimeline {
  if (!timeline.clips.some((entry) => entry.id === clipId)) {
    throw new CharacterPathClipRangeError()
  }
  const clips = sortCharacterPathClips(
    timeline.clips.map((entry) =>
      entry.id === clipId ? normalizeClip(clip) : entry,
    ),
  )
  assertNoOverlap(clips)
  return {...timeline, clips}
}

export function removeCharacterPathClip(
  timeline: CharacterPathTimeline,
  clipId: string,
): CharacterPathTimeline {
  return {
    ...timeline,
    clips: timeline.clips.filter((clip) => clip.id !== clipId),
  }
}

export function findCharacterPathClipConflict(
  timeline: CharacterPathTimeline,
  clip: CharacterPathClip,
): CharacterPathClip | undefined {
  return timeline.clips.find(
    (entry) => entry.id !== clip.id && overlaps(entry, clip),
  )
}

/** 片段内进度，末端及之后保持最后一个关键帧 */
export function characterPathClipProgress(
  clip: CharacterPathClip,
  timeMs: number,
): number {
  const duration = clip.endMs - clip.startMs
  const fraction = Math.min(1, Math.max(0, (timeMs - clip.startMs) / duration))
  return sampleProgress(clip.progressCurve, fraction)
}

export function resolvePathClipDrag({
  clip,
  positionMs,
  radiusMs,
  targetsMs,
  grid,
  sequenceLengthMs,
  timeline,
}: {
  clip: CharacterPathClip
  positionMs: number
  radiusMs: number
  targetsMs: readonly number[]
  grid: (positionMs: number) => number
  sequenceLengthMs: number
  timeline: CharacterPathTimeline
}) {
  const duration = clip.endMs - clip.startMs
  if (duration > sequenceLengthMs) return undefined
  try {
    const {value, snapMs} = resolveTimelineDrag({
      offsets: [0, duration],
      positionMs,
      radiusMs,
      targetsMs,
      grid,
      clamp: (timeMs) =>
        Math.min(Math.max(0, timeMs), sequenceLengthMs - duration),
      preview: (startMs) => {
        const candidate = {...clip, startMs, endMs: startMs + duration}
        if (findCharacterPathClipConflict(timeline, candidate)) {
          throw new CharacterPathClipOverlapError()
        }
        return candidate
      },
    })
    return {clip: value, snapMs}
  } catch (error) {
    if (!(error instanceof CharacterPathClipOverlapError)) throw error
    return undefined
  }
}
