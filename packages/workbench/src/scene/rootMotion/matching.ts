import {sourceTimeAt, stripEndMs} from '../animationStrips/model'
import type {AnimationStrip} from '../animationStrips/model'
import type {CharacterPathEvaluation} from '../characterPaths'
import {characterPathClipProgress} from '../characterPaths/timeline'
import type {RootAnalysis} from './analyze'

type ActivePath = Extract<CharacterPathEvaluation, {status: 'active'}>

function travel(path: ActivePath, from: number, to: number): number {
  if (path.motion) {
    return path.motion.distanceBetween(from, to) * path.motion.influence
  }
  // A standalone sample has only the current clip and uniform arc length.
  const progress = (ms: number) => characterPathClipProgress(path.clip, ms)
  return ((progress(to) - progress(from)) / 100) * path.totalLength
}

/** A signed phase lets reverse progress retrace the same steps on every seek. */
function wrap(value: number, cycle: number): number {
  const remainder = value % cycle
  if (
    Math.abs(remainder) < cycle * 1e-10 ||
    cycle - Math.abs(remainder) < cycle * 1e-10
  )
    return 0
  return remainder < 0 ? remainder + cycle : remainder
}

export function effectiveSync(
  strip: AnimationStrip,
  analysis: RootAnalysis | undefined,
  path: CharacterPathEvaluation | undefined,
  scale: number,
) {
  if (
    !analysis ||
    strip.rootMotion?.mode === 'original' ||
    path?.status !== 'active' ||
    path.motion?.influence === 0 ||
    !Number.isFinite(scale) ||
    scale <= 0 ||
    !(analysis.distance > 0 && analysis.speed > 0)
  )
    return 'manual'
  return strip.rootMotion?.synchronization ?? 'manual'
}

/** Map absolute timeline ms to absolute source ms within the trimmed gait cycle. */
export function matchRootTime(
  strip: AnimationStrip,
  analysis: RootAnalysis,
  timeMs: number,
  path: CharacterPathEvaluation | undefined,
  scale: number,
): number {
  const mode = effectiveSync(strip, analysis, path, scale)
  if (
    mode === 'manual' ||
    path?.status !== 'active' ||
    timeMs <= strip.startMs ||
    timeMs >= stripEndMs(strip)
  )
    return sourceTimeAt(strip, timeMs)

  // A strip may already be playing when the character reaches its first path.
  // Keep that source phase through path changes, pauses and the final hold.
  const start = Math.max(
    strip.startMs,
    path.motion?.firstStartMs ?? path.clip.startMs,
  )
  if (timeMs <= start) return sourceTimeAt(strip, timeMs)
  const phase = sourceTimeAt(strip, start)
  const meters = travel(path, start, timeMs) / scale
  if (!Number.isFinite(meters)) return sourceTimeAt(strip, timeMs)
  if (meters === 0) return phase

  const {sourceInMs, sourceOutMs} = strip
  if (mode === 'speed') {
    const elapsed = phase - sourceInMs + (meters * 1000) / analysis.speed
    return sourceInMs + wrap(elapsed, sourceOutMs - sourceInMs)
  }

  const distance = wrap(
    analysis.sample(phase).distance + meters,
    analysis.distance,
  )
  return Math.max(
    sourceInMs,
    Math.min(sourceOutMs, analysis.sourceAtDistance(distance)),
  )
}

/** Warn outside 0.5×–2× the gait speed. Count both legs of a reversal. */
export function speedMismatch(
  analysis: RootAnalysis,
  path: CharacterPathEvaluation | undefined,
  scale: number,
  strip?: AnimationStrip,
): boolean {
  if (path?.status !== 'active') return false
  const speed = analysis.speed * scale
  if (!Number.isFinite(speed) || speed <= 0) return false
  const {clip} = path
  const start = strip ? Math.max(clip.startMs, strip.startMs) : clip.startMs
  const end = strip ? Math.min(clip.endMs, stripEndMs(strip)) : clip.endMs
  if (start >= end) return false

  let previous = start
  let distance = 0
  for (const key of clip.progressCurve) {
    const time = clip.startMs + key.time * (clip.endMs - clip.startMs)
    if (time <= start || time >= end) continue
    distance += Math.abs(travel(path, previous, time))
    previous = time
  }
  distance += Math.abs(travel(path, previous, end))
  const rate = (distance * 1000) / ((end - start) * speed)
  return rate > 0 && (rate < 0.5 || rate > 2)
}
