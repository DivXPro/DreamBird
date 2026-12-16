import {Matrix4, PropertyBinding, Quaternion, Vector3} from 'three'
import type {AnimationClip, Bone, KeyframeTrack, Object3D} from 'three'
import type {AnimationStrip} from '../animationStrips/model'
import {defaultRootMotion} from './types'
import type {RootMotionSettings} from './types'

type Transform = {x: number; y: number; z: number; yaw: number}
type Motion = Transform & {distance: number}

export type MotionFeatures = Readonly<{
  kind: 'still' | 'travel' | 'complex' | 'turn' | 'jump'
  horizontal: boolean
  vertical: boolean
  turning: boolean
  /** Sampled horizontal path and end-to-end displacement in meters. */
  distance: number
  displacement: number
  /** Signed, unwrapped change of heading in radians. */
  yaw: number
}>

export type RootAnalysis = {
  /** Measured before applying any extraction settings. */
  readonly features: MotionFeatures
  readonly resolvedHorizontal: NonNullable<RootMotionSettings['horizontal']>
  readonly extractsYaw: boolean
  readonly boneName: string
  readonly hasPosition: boolean
  readonly hasRotation: boolean
  /** Horizontal meters per trimmed cycle and meters per source second. */
  readonly distance: number
  readonly speed: number
  readonly kind: MotionFeatures['kind']
  sample(sourceMs: number): Motion
  sourceAtDistance(meters: number): number
  correctModelPoint(
    point: Vector3,
    rotation: Quaternion,
    sourceMs: number,
  ): void
  correct(
    position: Vector3 | undefined,
    quaternion: Quaternion | undefined,
    sourceMs: number,
  ): void
}

type Channels = {position?: KeyframeTrack; quaternion?: KeyframeTrack}
type InterpolatedTrack = KeyframeTrack & {
  createInterpolant(): {evaluate(time: number): ArrayLike<number>}
}

const up = new Vector3(0, 1, 0)
const turnThreshold = Math.PI / 6

function varies(track: KeyframeTrack | undefined) {
  if (!track) return false
  const size = track.getValueSize()
  return track.values.some(
    (value, index, values) => value !== values[index % size],
  )
}

function rootChannels(
  model: Object3D,
  clip: AnimationClip,
  name?: string,
  rig?: Object3D,
) {
  const tracks = new Map<string, Channels>()
  for (const track of clip.tracks) {
    const path = PropertyBinding.parseTrackName(track.name)
    const property = path.propertyName
    if (
      path.objectName ||
      path.propertyIndex !== undefined ||
      (property !== 'position' && property !== 'quaternion')
    )
      continue
    const channels = tracks.get(path.nodeName) ?? {}
    channels[property] = track
    tracks.set(path.nodeName, channels)
  }

  let root: (Channels & {bone: Object3D}) | undefined
  let best = 0
  const hierarchy = rig ?? model
  hierarchy.traverse((bone) => {
    if (bone === rig) return
    if (name && name !== bone.name) return
    const channels = tracks.get(bone.name)
    if (!channels) return
    const top = rig
      ? bone.parent === rig
      : (bone as Bone).isBone && !(bone.parent as Bone | null)?.isBone
    const hips = /(hips?|pelvis)$/i.test(bone.name)
    const namedRoot = /root(_?motion)?$/i.test(bone.name)
    if (!name && !top && !hips && !namedRoot) return
    // Imported rigs often include constant tracks on a dummy root above the hips.
    const animated = varies(channels.position) || varies(channels.quaternion)
    const score =
      (animated ? 8 : 0) + (top ? 3 : 0) + (namedRoot ? 4 : hips ? 3 : 1)
    if (score > best) {
      root = {...channels, bone}
      best = score
    }
  })
  return root
}

// Include the imported rig's unit and axis conversion, excluding the actor
// transform in model.parent. Never refresh or write the live model matrices.
export function parentMatrix(model: Object3D, bone: Object3D) {
  const result = new Matrix4()
  const local = new Matrix4()
  for (let p = bone.parent; p && p !== model.parent; p = p.parent) {
    result.premultiply(
      p.matrixAutoUpdate
        ? local.compose(p.position, p.quaternion, p.scale)
        : p.matrix,
    )
  }
  return result
}

function classify(points: Transform[]): {
  features: MotionFeatures
  kind: RootAnalysis['kind']
  horizontal: 'linear' | 'smooth' | 'preserve'
} {
  const end = points[points.length - 1]
  const net = Math.hypot(end.x, end.z)
  let peak = 0
  let distance = 0
  let peakYaw = 0
  let deviation = 0
  let low = 0
  let high = 0
  points.forEach(({x, y, z}, i) => {
    const t = i / (points.length - 1)
    if (i) distance += Math.hypot(x - points[i - 1].x, z - points[i - 1].z)
    peakYaw = Math.max(peakYaw, Math.abs(points[i].yaw))
    peak = Math.max(peak, Math.hypot(x, z))
    deviation = Math.max(deviation, Math.hypot(x - end.x * t, z - end.z * t))
    low = Math.min(low, y)
    high = Math.max(high, y)
  })
  // Thresholds in meters allow ordinary hip sway, bob and small loop seams.
  const travel = net >= 0.12 && net >= peak * 0.5
  const curved = deviation > Math.max(0.12, net * 0.2)
  const horizontal = travel || peak > 0.18
  const vertical = high - low >= 0.24
  const turning = peakYaw >= turnThreshold
  const combined = Number(horizontal) + Number(vertical) + Number(turning) > 1
  let featureKind: MotionFeatures['kind'] = 'still'
  if (combined || (horizontal && (!travel || curved))) featureKind = 'complex'
  else if (horizontal) featureKind = 'travel'
  else if (vertical) featureKind = 'jump'
  else if (turning) featureKind = 'turn'
  const features: MotionFeatures = {
    kind: featureKind,
    horizontal,
    vertical,
    turning,
    distance,
    displacement: net,
    yaw: end.yaw,
  }
  // Preserve the existing automatic extraction policy, including returns
  // to the origin and turns that finish at the original heading.
  if (travel) {
    return curved
      ? {features, kind: 'complex', horizontal: 'smooth'}
      : {features, kind: 'travel', horizontal: 'linear'}
  }
  if (vertical) return {features, kind: 'jump', horizontal: 'preserve'}
  if (Math.abs(end.yaw) >= turnThreshold)
    return {features, kind: 'turn', horizontal: 'preserve'}
  return {
    features,
    kind: horizontal ? 'complex' : 'still',
    horizontal: 'preserve',
  }
}

function sampleRoot(
  model: Object3D,
  clip: AnimationClip,
  start: number,
  end: number,
  settings: RootMotionSettings,
  rig?: Object3D,
  metersPerUnit = 1,
) {
  const duration = end - start
  if (!Number.isFinite(duration) || duration <= 0) return
  const root = rootChannels(model, clip, settings.rootBone, rig)
  if (!root) return
  const basis = parentMatrix(model, root.bone)
  if (metersPerUnit !== 1)
    basis.premultiply(
      new Matrix4().makeScale(metersPerUnit, metersPerUnit, metersPerUnit),
    )
  const determinant = basis.determinant()
  if (!Number.isFinite(determinant) || determinant === 0)
    return 'invalidTransform' as const
  const inverse = basis.clone().invert()
  const localUp = up.clone().transformDirection(inverse)
  if (determinant < 0) localUp.negate()

  const vertical = (settings.vertical ?? 'preserve') !== 'preserve'
  // Locks must match the source interpolant even on uneven or stepped keys.
  // Snapshot these channels so the cached result never reads a live track.
  const exact = vertical || settings.horizontal === 'lock'
  const translation = (
    (exact ? root.position?.clone() : root.position) as
      | InterpolatedTrack
      | undefined
  )?.createInterpolant()
  const rotation = (
    root.quaternion as InterpolatedTrack | undefined
  )?.createInterpolant()
  function positionAt(ms: number) {
    return translation
      ? new Vector3()
          .fromArray(translation.evaluate(ms / 1000))
          .applyMatrix4(basis)
      : new Vector3()
  }
  const origin = positionAt(start)
  const initial = new Quaternion()
  if (rotation) initial.fromArray(rotation.evaluate(start / 1000)).invert()
  const relative = new Quaternion()
  let yaw = 0
  const steps = Math.min(12000, Math.max(2, Math.ceil((duration * 60) / 1000)))
  const raw = Array.from({length: steps + 1}, (_, i) => {
    const ms = start + (duration * i) / steps
    const {x, y, z} = positionAt(ms).sub(origin)
    if (rotation && i > 0) {
      // Swing-twist decomposition relative to the first pose, unwrapped for
      // rotations through +/-pi and complete turns. q and -q are equivalent.
      relative.fromArray(rotation.evaluate(ms / 1000)).multiply(initial)
      const twist =
        relative.x * localUp.x + relative.y * localUp.y + relative.z * localUp.z
      if (Math.hypot(twist, relative.w) > 1e-6) {
        const delta = 2 * Math.atan2(twist, relative.w) - yaw
        yaw += Math.atan2(Math.sin(delta), Math.cos(delta))
      }
    }
    return {x, y, z, yaw}
  })
  return {
    root,
    raw,
    basis,
    inverse,
    localUp,
    positionAt,
    origin,
    vertical,
    exact,
  }
}

export function measureSourceMotion(
  model: Object3D,
  clip: AnimationClip,
  rig?: Object3D,
  metersPerUnit = 1,
) {
  const samples = sampleRoot(
    model,
    clip,
    0,
    clip.duration * 1000,
    defaultRootMotion,
    rig,
    metersPerUnit,
  )
  if (!samples || samples === 'invalidTransform') return samples
  return {boneName: samples.root.bone.name, ...classify(samples.raw).features}
}

function analyze(
  model: Object3D,
  clip: AnimationClip,
  start: number,
  end: number,
  settings: RootMotionSettings,
  alignment?: AnimationStrip['rootAlignment'],
): RootAnalysis | undefined {
  const samples = sampleRoot(model, clip, start, end, settings)
  if (!samples || samples === 'invalidTransform') return
  const {
    root,
    raw,
    basis,
    inverse,
    localUp,
    positionAt,
    origin,
    vertical,
    exact,
  } = samples
  const steps = raw.length - 1
  const duration = end - start
  // A trim must not start several strides away from the actor. Remove the
  // skipped travel only from the pose, retaining the clip's initial hip offset.
  const trimOffset = origin.clone().sub(positionAt(0))
  const {features, kind, horizontal: automatic} = classify(raw)
  const last = raw[steps]
  let horizontal: RootMotionSettings['horizontal'] = automatic
  if (settings.horizontal && settings.horizontal !== 'auto')
    horizontal = settings.horizontal
  else if (automatic === 'preserve' && root.position) {
    // A tiny cut from a long walk still carries the offset of the skipped
    // strides. Use the full source to distinguish it from an idle sway.
    const trimmed = start > 0 || end < clip.duration * 1000
    const full = trimmed
      ? positionAt(clip.duration * 1000).sub(positionAt(0))
      : undefined
    const force = settings.mode === 'apply' || settings.mode === 'inPlace'
    if (force && kind === 'complex') horizontal = 'smooth'
    else if (force || (full && Math.hypot(full.x, full.z) >= 0.12))
      horizontal = 'linear'
  }
  const turn =
    settings.rotation === 'extract' ||
    ((settings.rotation ?? 'auto') === 'auto' &&
      settings.mode !== 'inPlace' &&
      Math.abs(last.yaw) >= turnThreshold)

  // A symmetric moving average follows curved paths without lag, retaining
  // both endpoints so consecutive cycles have exactly the measured stride.
  const radius = Math.round((150 * steps) / duration)
  let distance = 0
  const points: Omit<Motion, 'y'>[] = []
  for (let i = 0; i <= steps; i++) {
    const point = raw[i]
    let x = 0
    let z = 0
    if (horizontal === 'linear') {
      x = (last.x * i) / steps
      z = (last.z * i) / steps
    } else if (horizontal === 'smooth' || horizontal === 'lock') {
      const r = horizontal === 'lock' ? 0 : Math.min(i, steps - i, radius)
      for (let j = i - r; j <= i + r; j++) {
        x += raw[j].x
        z += raw[j].z
      }
      x /= 2 * r + 1
      z /= 2 * r + 1
    }
    if (i) distance += Math.hypot(x - points[i - 1].x, z - points[i - 1].z)
    points.push({
      x,
      z,
      yaw: turn ? point.yaw : 0,
      distance,
    })
  }

  function sample(sourceMs: number): Motion {
    const index = Math.min(
      steps,
      Math.max(0, ((sourceMs - start) / duration) * steps),
    )
    const i = Math.min(steps - 1, Math.floor(index))
    const a = points[i],
      b = points[i + 1],
      t = index - i
    const locked = exact
      ? positionAt(Math.min(end, Math.max(start, sourceMs))).sub(origin)
      : undefined
    return {
      x: locked && horizontal === 'lock' ? locked.x : a.x + (b.x - a.x) * t,
      y: vertical && locked ? locked.y : 0,
      z: locked && horizontal === 'lock' ? locked.z : a.z + (b.z - a.z) * t,
      yaw: a.yaw + (b.yaw - a.yaw) * t,
      distance: a.distance + (b.distance - a.distance) * t,
    }
  }

  function removeTravel(position: Vector3, motion: Motion) {
    if (horizontal !== 'preserve') {
      position.x -= trimOffset.x + motion.x
      position.z -= trimOffset.z + motion.z
    }
    position.y -= motion.y
    if (motion.yaw) position.applyAxisAngle(up, -motion.yaw)
    if (alignment) {
      position.applyAxisAngle(up, alignment.yaw)
      position.x += alignment.x
      position.y += alignment.y
      position.z += alignment.z
    }
  }
  return {
    correctModelPoint(point, rotation, sourceMs) {
      const motion = sample(sourceMs)
      removeTravel(point, motion)
      const yaw = (alignment?.yaw ?? 0) - motion.yaw
      if (yaw) rotation.premultiply(new Quaternion().setFromAxisAngle(up, yaw))
    },
    boneName: root.bone.name,
    hasPosition: !!root.position,
    hasRotation: !!root.quaternion,
    kind,
    features,
    resolvedHorizontal: horizontal,
    extractsYaw: turn,
    distance,
    speed: (distance * 1000) / duration,
    sample,
    sourceAtDistance(meters) {
      if (meters <= 0 || !distance) return start
      if (meters >= distance) return end
      let lo = 0,
        hi = steps
      while (hi - lo > 1) {
        const mid = (lo + hi) >>> 1
        if (points[mid].distance < meters) lo = mid
        else hi = mid
      }
      const a = points[lo].distance,
        b = points[hi].distance
      return start + (duration * (lo + (meters - a) / (b - a))) / steps
    },
    correct(position, quaternion, sourceMs) {
      const motion = sample(sourceMs)
      // Invert translation first, then yaw about the model pivot. Reapplying
      // the extracted actor transform must recover the original world pose.
      if (
        position &&
        (horizontal !== 'preserve' || vertical || motion.yaw || alignment)
      ) {
        position.applyMatrix4(basis)
        removeTravel(position, motion)
        position.applyMatrix4(inverse)
      }
      const yaw = (alignment?.yaw ?? 0) - motion.yaw
      if (quaternion && yaw) {
        quaternion.premultiply(new Quaternion().setFromAxisAngle(localUp, yaw))
      }
    },
  }
}

type Cache = Map<string, RootAnalysis | undefined>
const cache = new WeakMap<Object3D, WeakMap<AnimationClip, Cache>>()

export function analyzeRootMotion(
  model: Object3D,
  clip: AnimationClip,
  strip: AnimationStrip,
): RootAnalysis | undefined {
  let clips = cache.get(model)
  if (!clips) cache.set(model, (clips = new WeakMap()))
  let entries = clips.get(clip)
  if (!entries) clips.set(clip, (entries = new Map()))
  const {
    sourceInMs: start,
    sourceOutMs: end,
    rootMotion: settings = defaultRootMotion,
  } = strip
  const key = JSON.stringify([
    start,
    end,
    settings.rootBone,
    settings.horizontal,
    settings.vertical,
    settings.rotation,
    settings.mode,
    strip.rootAlignment,
  ])
  if (!entries.has(key)) {
    // Bound transient trim edits while still sharing results across repeats.
    if (entries.size >= 16) entries.delete(entries.keys().next().value!)
    entries.set(
      key,
      analyze(model, clip, start, end, settings, strip.rootAlignment),
    )
  }
  return entries.get(key)
}
