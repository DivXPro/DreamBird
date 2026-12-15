import type {AnimationClip, Object3D} from 'three'
import {
  sampleActionEditorChannels,
  type ActionEditorObjectValues,
} from '../actionEditor/keys'
import {
  editableActionFor,
  sourceTimeAt,
  stripEndMs,
  type AnimationStrip,
  type AnimationTracks,
} from '../animationStrips/model'
import type {CharacterPathEvaluation} from '../characterPaths'
import {analyzeRootMotion, type RootAnalysis} from './analyze'
import {matchRootTime} from './matching'

export type Displacement = {x: number; y: number; z: number; yaw: number}
export type RootSample = {analysis: RootAnalysis; sourceMs: number}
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
    return {
      x: move ? sample.x : 0,
      z: move ? sample.z : 0,
      y: settings?.vertical === 'extract' ? sample.y : 0,
      yaw: settings?.rotation === 'preserve' ? 0 : sample.yaw,
    }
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

type Interval = {start: number; end: number; layers: AnimationStrip[]}
type MotionPlan = {intervals: Interval[]; objects: AnimationStrip[]}
const plans = new WeakMap<AnimationTracks, MotionPlan>()
/** Documents are immutable. Split only at authored boundaries, never per render frame. */
function planFor(document: AnimationTracks) {
  const prior = plans.get(document)
  if (prior) return prior
  const bones: AnimationStrip[] = [],
    objects: AnimationStrip[] = []
  for (const track of document.tracks) {
    for (const strip of track.strips) {
      if (track.kind === 'object') objects.push(strip)
      else bones.push(strip)
    }
  }
  const intervals: Interval[] = []
  if (
    bones.some(
      (strip) => strip.rootMotion && strip.rootMotion.mode !== 'original',
    )
  ) {
    const boundaries = [
      ...new Set(bones.flatMap((s) => [s.startMs, stripEndMs(s)])),
    ].sort((a, b) => a - b)
    for (let i = 1; i < boundaries.length; i++) {
      const start = boundaries[i - 1]!,
        end = boundaries[i]!
      const layers = bones.filter(
        (s) => s.startMs <= start && stripEndMs(s) > start,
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
    type Owner = {strip: AnimationStrip; analysis: RootAnalysis}
    let position: Owner | undefined
    let rotation: Owner | undefined
    for (const strip of layers) {
      const clip = clipFor(strip.assetId)
      if (!clip) continue
      const analysis = analyzeRootMotion(model, clip, strip)
      if (!analysis) continue
      const owner = {strip, analysis}
      if (analysis.hasPosition) position = owner
      if (analysis.hasRotation) rotation = owner
      if (
        strip.rootMotion &&
        strip.rootMotion.mode !== 'original' &&
        timeMs < end
      ) {
        samples.set(strip, {
          analysis,
          sourceMs: matchRootTime(strip, analysis, timeMs, path, scale),
        })
      }
    }
    if (timeMs < end) footOwner = (position ?? rotation)?.strip
    const until = Math.min(timeMs, end)
    const delta = (owner: Owner | undefined, after: number) => {
      const from = Math.max(start, after)
      if (!owner || until <= from) return identity()
      const {strip, analysis} = owner
      if (
        strip.rootMotion?.mode !== 'auto' &&
        strip.rootMotion?.mode !== 'apply'
      )
        return identity()
      return between(
        motionAt(strip, analysis, from),
        motionAt(strip, analysis, until),
      )
    }
    const step = delta(position, positionStart)
    if (position !== rotation || positionStart !== rotationStart)
      step.yaw = delta(rotation, rotationStart).yaw
    displacement = compose(displacement, step)
  }
  return {displacement, samples, anchor, footOwner}
}
