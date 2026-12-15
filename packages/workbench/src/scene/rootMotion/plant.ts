import {remapCycle} from '../animationStrips/playbackCurve'
import type {AnimationStrip} from '../animationStrips/model'
import type {CharacterPathEvaluation} from '../characterPaths'
import type {FootTrack} from './contacts'
import type {RootSample} from './evaluate'

/** Invert the same signed arc length used by matchRootTime. Work backwards
 * through monotone progress segments so a reversal within a plant keeps its
 * original anchor. Pauses consume no stride, including the final path hold. */
function pathEntry(
  strip: AnimationStrip,
  sample: RootSample,
  timeMs: number,
  path: Extract<CharacterPathEvaluation, {status: 'active'}>,
  scale: number,
  lower: number,
  upper: number,
) {
  const {clip, motion} = path
  const {analysis, sourceMs} = sample
  const duration = strip.sourceOutMs - strip.sourceInMs
  const at = (source: number) => {
    const offset = source - strip.sourceInMs
    if (strip.rootMotion?.synchronization === 'speed')
      return (offset * analysis.speed) / 1000
    const loop = Math.floor(offset / duration)
    return (
      loop * analysis.distance +
      analysis.sample(source - loop * duration).distance
    )
  }
  const current = at(sourceMs)
  const min = at(lower) - current,
    max = at(upper) - current
  const first = Math.max(strip.startMs, clip.startMs)
  const distance = (ms: number) =>
    (-motion!.distanceBetween(ms, timeMs) * motion!.influence) / scale
  let to = Math.min(timeMs, clip.endMs)
  for (let i = clip.progressCurve.length - 1; i >= 0 && to > first; i--) {
    let from = Math.max(
      first,
      clip.startMs + clip.progressCurve[i]!.time * (clip.endMs - clip.startMs),
    )
    if (from >= to) continue
    const d = distance(from)
    if (d < min - 1e-7 || d > max + 1e-7) {
      for (let step = 0; step < 24 && to - from > 0.001; step++) {
        const mid = (from + to) / 2
        const travel = distance(mid)
        if (travel < min || travel > max) from = mid
        else to = mid
      }
      return to
    }
    to = from
  }
  return first
}

function smooth(x: number) {
  const t = Math.max(0, Math.min(1, x))
  return t * t * (3 - 2 * t)
}

/** Resolve from absolute time, never from the previously rendered frame. */
export function footPlant(
  foot: Pick<FootTrack, 'contacts'>,
  strip: AnimationStrip,
  sample: RootSample,
  timeMs: number,
  path: CharacterPathEvaluation | undefined,
  scale: number,
  blendMs: number,
) {
  const source = sample.sourceMs
  const {contacts} = foot
  const current = contacts.find((c) => source >= c.startMs && source <= c.endMs)
  if (!current) return
  const {sourceInMs: start, sourceOutMs: end} = strip
  const duration = end - start
  const first = contacts[0]!,
    last = contacts[contacts.length - 1]!
  const joined = first.startMs <= start + 1e-4 && last.endMs >= end - 1e-4
  const full = joined && first === last
  const lower =
    joined && current === first ? last.startMs - duration : current.startMs
  const upper =
    joined && current === last ? first.endMs + duration : current.endMs
  const fade = Math.min(blendMs, (upper - lower) / 2)
  const weight =
    full || fade <= 0
      ? 1
      : smooth(Math.min(source - lower, upper - source) / fade)
  if (weight <= 0) return
  const sync = strip.rootMotion?.synchronization
  const active =
    path?.status === 'active' && path.motion && path.motion.influence > 0
  const earliest = active
    ? Math.max(strip.startMs, path.clip.startMs)
    : strip.startMs
  if (full) return {weight, anchorMs: earliest}
  let anchorMs: number
  if (
    active &&
    scale > 0 &&
    sample.analysis.distance > 0 &&
    (sync === 'speed' || sync === 'distance')
  ) {
    anchorMs = pathEntry(strip, sample, timeMs, path, scale, lower, upper)
  } else {
    const elapsed = strip.playbackCurve
      ? duration *
        (remapCycle(strip.playbackCurve, (source - start) / duration, true) -
          remapCycle(strip.playbackCurve, (lower - start) / duration, true))
      : source - lower
    anchorMs = Math.max(earliest, timeMs - elapsed)
  }
  return {weight, anchorMs}
}
