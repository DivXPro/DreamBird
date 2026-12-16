import type {AnimationClip, Object3D} from 'three'
import {boneMaskWeight} from '../animationStrips/boneMask'
import {
  sampleActionEditorChannels,
  type ActionEditorObjectValues,
} from '../actionEditor/keys'
import {
  editableActionFor,
  playableTracks,
  stripFades,
  stripWeight,
  type AnimationTrack,
  sourceTimeAt,
  stripEndMs,
  type AnimationStrip,
  type AnimationTracks,
} from '../animationStrips/model'
import type {CharacterPathEvaluation} from '../characterPaths'
import {analyzeRootMotion, type RootAnalysis} from './analyze'
import {matchRootTime} from './matching'

export type Displacement = {x: number; y: number; z: number; yaw: number}
export type RootSample = {
  analysis: RootAnalysis
  sourceMs: number
  weight?: number
}
export type RootMotionFrame = {
  footOwner?: AnimationStrip
  samples: Map<AnimationStrip, RootSample>
  displacement: Displacement
  anchor?: ActionEditorObjectValues
}
const identity = (): Displacement => ({x: 0, y: 0, z: 0, yaw: 0})

/** Compose in the Y-up model frame. A turning stride changes the next stride's heading. */
function compose(a: Displacement, b: Displacement): Displacement {
  const c = Math.cos(a.yaw),
    s = Math.sin(a.yaw)
  return {
    x: a.x + c * b.x + s * b.z,
    y: a.y + b.y,
    z: a.z + c * b.z - s * b.x,
    yaw: a.yaw + b.yaw,
  }
}

function between(a: Displacement, b: Displacement): Displacement {
  const c = Math.cos(a.yaw),
    s = Math.sin(a.yaw)
  const x = b.x - a.x,
    z = b.z - a.z
  return {x: c * x - s * z, y: b.y - a.y, z: c * z + s * x, yaw: b.yaw - a.yaw}
}

export function motionAt(
  strip: AnimationStrip,
  analysis: RootAnalysis,
  timeMs: number,
): Displacement {
  const duration = strip.sourceOutMs - strip.sourceInMs
  const elapsed = Math.max(
    0,
    Math.min(timeMs, stripEndMs(strip)) - strip.startMs,
  )
  if (!elapsed || duration <= 0) return identity()
  let cycles = Math.floor((elapsed + 1e-6) / duration)
  // Count complete strides in scene time, then sample the same eased phase as the pose.
  const remainder = elapsed - cycles * duration
  const sourceMs = strip.playbackCurve
    ? sourceTimeAt(strip, timeMs)
    : strip.sourceInMs + remainder
  const settings = strip.rootMotion
  function at(time: number) {
    const sample = analysis.sample(time)
    const move =
      settings?.horizontal !== 'lock' && settings?.horizontal !== 'preserve'
    const motion = {
      x: move ? sample.x : 0,
      z: move ? sample.z : 0,
      y: settings?.vertical === 'extract' ? sample.y : 0,
      yaw: settings?.rotation === 'preserve' ? 0 : sample.yaw,
    }
    // The pose now lives in the aligned coordinate system. Conjugate
    // travel by the same transform, including its pivot when turning.
    const offset = strip.rootAlignment
    return offset
      ? compose(compose(offset, motion), between(offset, identity()))
      : motion
  }
  if (!cycles) return at(sourceMs)
  let result = identity()
  let stride = at(strip.sourceOutMs)
  while (cycles > 0) {
    if (cycles % 2 === 1) result = compose(result, stride)
    cycles = Math.floor(cycles / 2)
    if (cycles) stride = compose(stride, stride)
  }
  return remainder > 1e-6 ? compose(result, at(sourceMs)) : result
}

type Layer = {
  track: AnimationTrack
  strip: AnimationStrip
  fades: ReturnType<typeof stripFades>
}
type Interval = {start: number; end: number; layers: Layer[]}

function boundariesFor({strip, fades}: Layer) {
  const {startMs} = strip
  const {blendInMs = 0, blendOutMs = 0} = fades
  const endMs = stripEndMs(strip)
  const duration = endMs - startMs
  // Keep envelopes linear within each interval, including overlapping ramps.
  if (blendInMs + blendOutMs > duration) {
    const peak = startMs + duration * (blendInMs / (blendInMs + blendOutMs))
    return [startMs, peak, endMs]
  }
  return [startMs, startMs + blendInMs, endMs - blendOutMs, endMs]
}
type MotionPlan = {intervals: Interval[]; objects: AnimationStrip[]}
const plans = new WeakMap<AnimationTracks, MotionPlan>()
/** Documents are immutable. Split only at authored boundaries, never per render frame. */
function planFor(document: AnimationTracks) {
  const prior = plans.get(document)
  if (prior) return prior
  const bones: Layer[] = [],
    objects: AnimationStrip[] = []
  for (const track of playableTracks(document)) {
    for (const strip of track.strips) {
      if (track.kind === 'object') objects.push(strip)
      else if (strip.influence !== 0)
        bones.push({strip, track, fades: stripFades(document, track, strip)})
    }
  }
  const intervals: Interval[] = []
  if (
    bones.some(
      ({strip}) => strip.rootMotion && strip.rootMotion.mode !== 'original',
    )
  ) {
    const boundaries = [...new Set(bones.flatMap(boundariesFor))].sort(
      (a, b) => a - b,
    )
    for (let i = 1; i < boundaries.length; i++) {
      const start = boundaries[i - 1]!,
        end = boundaries[i]!
      const layers = bones.filter(
        ({strip}) => strip.startMs <= start && stripEndMs(strip) > start,
      )
      if (layers.length) intervals.push({start, end, layers})
    }
  }
  const plan = {intervals, objects}
  plans.set(document, plan)
  return plan
}

export function evaluateRootMotion(
  model: Object3D,
  document: AnimationTracks,
  clipFor: (id: string) => AnimationClip | undefined,
  timeMs: number,
  path: CharacterPathEvaluation | undefined,
  scale: number,
): RootMotionFrame | undefined {
  const {intervals, objects} = planFor(document)
  if (!intervals.length) return
  const samples = new Map<AnimationStrip, RootSample>()
  let footOwner: AnimationStrip | undefined
  let displacement = identity()
  let anchor: ActionEditorObjectValues | undefined
  let positionStart = 0,
    rotationStart = 0
  // Resume free locomotion at the last authored object endpoint. An active
  // object channel owns only that channel, for precisely its own time range.
  for (const strip of objects) {
    if (strip.startMs > timeMs) continue
    const action = editableActionFor(document, strip)
    if (!action?.channels.length) continue
    const end = stripEndMs(strip)
    const value = sampleActionEditorChannels(
      action.channels,
      sourceTimeAt(strip, timeMs),
    ).object
    if (value.position && end >= positionStart) {
      positionStart = end
      anchor = {...anchor, position: value.position}
    }
    if (value.quaternion && end >= rotationStart) {
      rotationStart = end
      anchor = {...anchor, quaternion: value.quaternion}
    }
  }
  for (const {start, end, layers} of intervals) {
    if (start > timeMs) break
    const until = Math.min(timeMs, end)
    const step = identity()
    let position: AnimationStrip | undefined
    let rotation: AnimationStrip | undefined
    for (const {track, strip, fades} of layers) {
      const clip = clipFor(strip.assetId)
      if (!clip) continue
      const analysis = analyzeRootMotion(model, clip, strip)
      if (!analysis) continue
      const mask = boneMaskWeight(model, strip.mask, analysis.boneName)
      if (mask === 0) continue
      const mode = strip.rootMotion?.mode
      const weightAt = (ms: number) =>
        mask * stripWeight(track, strip, ms, fades)
      const weight = timeMs < end ? weightAt(timeMs) : 0
      if (weight > 0) {
        if (analysis.hasPosition) position = strip
        if (analysis.hasRotation) rotation = strip
        if (mode && mode !== 'original') {
          samples.set(strip, {
            analysis,
            weight,
            sourceMs: matchRootTime(strip, analysis, timeMs, path, scale),
          })
        }
      }

      // Blend interval displacements, never absolute actor positions. The
      // midpoint is the mean linear influence over the elapsed interval.
      // This keeps direct seeks independent of playback/export frame rate.
      const delta = (from: number) =>
        mode === 'auto' || mode === 'apply'
          ? between(
              motionAt(strip, analysis, from),
              motionAt(strip, analysis, until),
            )
          : identity()
      const additive = track.blend === 'additive'
      const fromPosition = Math.max(start, positionStart)
      const fromRotation = Math.max(start, rotationStart)
      let move: Displacement | undefined
      if (analysis.hasPosition && until > fromPosition) {
        move = delta(fromPosition)
        const weight = weightAt((fromPosition + until) / 2)
        const keep = additive ? 1 : 1 - weight
        step.x = step.x * keep + move.x * weight
        step.y = step.y * keep + move.y * weight
        step.z = step.z * keep + move.z * weight
      }
      if (analysis.hasRotation && until > fromRotation) {
        const turn =
          move && fromPosition === fromRotation ? move : delta(fromRotation)
        const weight = weightAt((fromRotation + until) / 2)
        step.yaw = step.yaw * (additive ? 1 : 1 - weight) + turn.yaw * weight
      }
    }
    if (timeMs < end) footOwner = position ?? rotation
    displacement = compose(displacement, step)
  }
  return {displacement, samples, anchor, footOwner}
}
