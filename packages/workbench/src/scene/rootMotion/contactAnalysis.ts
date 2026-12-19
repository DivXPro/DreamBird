import {Object3D, PropertyBinding, Quaternion, Vector3} from 'three'
import type {AnimationClip, Bone, KeyframeTrack} from 'three'
import type {AnimationStrip} from '../animationStrips/model'

type Mapper = typeof import('@dreamerbird/threeik').suggestBoneMap
type Interval = {startMs: number; endMs: number}
export type FootTrack = {
  hip: string
  knee: string
  ankle: string
  soleHeight: number
  contacts: Interval[]
  sampleAnkle(sourceMs: number): {position: Vector3; rotation: Quaternion}
}
export type FootContacts = {pelvis: string; left: FootTrack; right: FootTrack}

type Leg = {hip: Bone; knee: Bone; ankle: Bone}

function below(joint: Bone, ancestor: Bone): boolean {
  for (let node = joint.parent; node; node = node.parent) {
    if (node === ancestor) return true
  }
  return false
}

function findLegs(model: Object3D, suggestBoneMap: Mapper) {
  const bones = new Map<string, Bone>()
  model.traverse((node) => {
    if ((node as Bone).isBone && node.name) bones.set(node.name, node as Bone)
  })
  const names = [...bones.keys()]
  const {map} = suggestBoneMap(names)
  const find = (key: string, fallback: RegExp) =>
    bones.get(map.findModelBone(key) ?? '') ??
    bones.get(
      names.find((name) => fallback.test(name.replace(/[._:\s-]/g, ''))) ?? '',
    )
  const pelvis = find('Hips', /(?:hips|pelvis)$/i)
  if (!pelvis) return
  function leg(side: 'Left' | 'Right'): Leg | undefined {
    // Match e.g. LeftThigh, thigh.L and J_Bip_L_UpperLeg.
    const match = (name: string) =>
      new RegExp(
        `(?:(?:${side}|${side[0]})(?:${name})|(?:${name})${side[0]})$`,
        'i',
      )
    const hip = find(side + 'UpperLeg', match('upperleg|upleg|thigh|hip'))
    const knee =
      find(side + 'LowerLeg', match('lowerleg|knee|shin|calf')) ??
      find(side + 'LowerLeg', new RegExp(`${side}leg$`, 'i'))
    const ankle = find(side + 'Foot', match('foot|ankle'))
    if (hip && knee && ankle && below(ankle, knee) && below(knee, hip))
      return {hip, knee, ankle}
  }
  const left = leg('Left'),
    right = leg('Right')
  if (left && right && below(left.hip, pelvis) && below(right.hip, pelvis))
    return {left, right, pelvis}
}

type InterpolatedTrack = KeyframeTrack & {
  createInterpolant(): {evaluate(time: number): ArrayLike<number>}
}

/** Copy only the ancestors needed for the two ankles. No mixers, meshes or live matrix updates. */
function detachedSampler(
  model: Object3D,
  clip: AnimationClip,
  left: Leg,
  right: Leg,
) {
  const copies = new Map<Object3D, Object3D>()
  const bones = new Map<string, Object3D>()
  function copy(node: Object3D): Object3D {
    const known = copies.get(node)
    if (known) return known
    const clone = new Object3D()
    if (node.matrixAutoUpdate) {
      clone.position.copy(node.position)
      clone.quaternion.copy(node.quaternion)
      clone.scale.copy(node.scale)
    } else {
      node.matrix.decompose(clone.position, clone.quaternion, clone.scale)
    }
    if (node !== model && node.parent) copy(node.parent).add(clone)
    copies.set(node, clone)
    if ((node as Bone).isBone) bones.set(node.name, clone)
    return clone
  }
  copy(left.ankle)
  copy(right.ankle)
  const root = copy(model)
  const updates: ((time: number) => void)[] = []
  for (const track of clip.tracks) {
    const {nodeName, propertyName, objectName, propertyIndex} =
      PropertyBinding.parseTrackName(track.name)
    const bone = bones.get(nodeName)
    if (
      !bone ||
      objectName ||
      propertyIndex !== undefined ||
      (propertyName !== 'position' &&
        propertyName !== 'quaternion' &&
        propertyName !== 'scale')
    )
      continue
    const target = bone[propertyName]
    const interpolant = (track as InterpolatedTrack).createInterpolant()
    updates.push((time) => target.fromArray(interpolant.evaluate(time)))
  }
  if (!updates.length) return
  let previous = NaN
  function seek(ms: number) {
    if (ms === previous) return
    for (const update of updates) update(ms / 1000)
    root.updateMatrixWorld(true)
    previous = ms
  }
  seek(0)
  const position = (bone: Bone) =>
    new Vector3().setFromMatrixPosition(copy(bone).matrixWorld)
  function leg({hip, knee, ankle}: Leg) {
    const length =
      position(hip).distanceTo(position(knee)) +
      position(knee).distanceTo(position(ankle))
    const joint = copy(ankle)
    const scale = new Vector3()
    return {
      hip: hip.name,
      knee: knee.name,
      ankle: ankle.name,
      length,
      position: () => position(ankle),
      sampleAnkle(sourceMs: number) {
        seek(sourceMs)
        const position = new Vector3(),
          rotation = new Quaternion()
        joint.matrixWorld.decompose(position, rotation, scale)
        return {position, rotation: rotation.normalize()}
      },
    }
  }
  return {left: leg(left), right: leg(right), seek}
}

type SampledLeg = NonNullable<ReturnType<typeof detachedSampler>>['left']

// A shared floor prevents a leg held aloft for the entire clip from planting.
// Use a low percentile rather than a single potentially noisy minimum.
function floorHeight(points: Vector3[]) {
  const heights = points.map((p) => p.y).sort((a, b) => a - b)
  return heights[Math.floor((points.length - 1) * 0.03)]!
}

function detect(
  leg: SampledLeg,
  points: Vector3[],
  floor: number,
  duration: number,
): FootTrack {
  const {length, hip, knee, ankle, sampleAnkle} = leg
  const steps = points.length - 1
  const dt = duration / steps
  const candidates: {time: number; speed: number}[] = []
  let lifted = false
  const velocity = new Vector3()
  for (let i = 0; i <= steps; i++) {
    const elevation = points[i]!.y - floor
    if (elevation > 0.07 * length) lifted = true
    if (elevation > 0.045 * length) continue
    const before = Math.max(0, i - 1),
      after = Math.min(steps, i + 1)
    velocity
      .subVectors(points[after]!, points[before]!)
      .multiplyScalar(1000 / ((after - before) * dt))
    if (Math.abs(velocity.y) > 0.55 * length) continue
    candidates.push({
      time: i === steps ? duration : i * dt,
      speed: Math.hypot(velocity.x, velocity.z),
    })
  }

  // In-place walks have a sustained backwards velocity during stance. Adapt
  // to it only if this foot also lifts; a low horizontal slide is not a plant.
  const speeds = candidates.map((p) => p.speed).sort((a, b) => a - b)
  const stance = lifted ? speeds[Math.floor(speeds.length * 0.2)] ?? 0 : 0
  const limit = Math.max(0.65 * length, stance * 1.45)
  const contacts: Interval[] = []
  for (const {time, speed} of candidates) {
    if (speed > limit) continue
    const last = contacts[contacts.length - 1]
    // Bridge up to 35 ms of capture jitter; discard isolated short impulses.
    if (last && time - last.endMs <= dt + 35) last.endMs = time
    else contacts.push({startMs: time, endMs: time})
  }
  const first = contacts[0],
    last = contacts[contacts.length - 1]
  const wraps =
    first &&
    last &&
    first !== last &&
    first.startMs === 0 &&
    last.endMs === duration &&
    first.endMs + duration - last.startMs >= 60
  return {
    hip,
    knee,
    ankle,
    sampleAnkle,
    soleHeight: Math.max(0, Math.min(0.18 * length, floor)),
    contacts: contacts.filter(
      (interval) =>
        interval.endMs - interval.startMs >= Math.min(60, duration) - 1e-6 ||
        (wraps && (interval === first || interval === last)),
    ),
  }
}

function analyze(
  mapper: Mapper,
  model: Object3D,
  clip: AnimationClip,
): FootContacts | undefined {
  const legs = findLegs(model, mapper)
  if (!legs || !Number.isFinite(clip.duration) || clip.duration <= 0) return
  const sampler = detachedSampler(model, clip, legs.left, legs.right)
  if (!sampler || !(sampler.left.length > 0 && sampler.right.length > 0)) return
  const duration = clip.duration * 1000
  const steps = Math.min(12000, Math.max(2, Math.ceil(clip.duration * 60)))
  const left: Vector3[] = [],
    right: Vector3[] = []
  for (let i = 0; i <= steps; i++) {
    sampler.seek((i * duration) / steps)
    left.push(sampler.left.position())
    right.push(sampler.right.position())
  }
  const floor = Math.min(floorHeight(left), floorHeight(right))
  if (!Number.isFinite(floor)) return
  return {
    pelvis: legs.pelvis.name,
    left: detect(sampler.left, left, floor, duration),
    right: detect(sampler.right, right, floor, duration),
  }
}

type Cache = {full?: FootContacts; trims: Map<string, FootContacts>}
const cache = new WeakMap<Object3D, WeakMap<AnimationClip, Cache>>()

/** Detect before trimming so a cut made entirely in midair keeps the original floor. */
export function analyzeFootContacts(
  mapper: Mapper,
  model: Object3D,
  clip: AnimationClip,
  strip: AnimationStrip,
): FootContacts | undefined {
  let clips = cache.get(model)
  if (!clips) cache.set(model, (clips = new WeakMap()))
  let entry = clips.get(clip)
  if (!entry)
    clips.set(
      clip,
      (entry = {full: analyze(mapper, model, clip), trims: new Map()}),
    )
  const {full, trims} = entry
  const {sourceInMs: start, sourceOutMs: end} = strip
  if (!full || !(end > start)) return
  if (start === 0 && end === clip.duration * 1000) return full
  const key = start + ':' + end
  const existing = trims.get(key)
  if (existing) return existing
  const cut = (foot: FootTrack) => ({
    ...foot,
    contacts: foot.contacts
      .filter(({startMs, endMs}) => startMs < end && endMs > start)
      .map(({startMs, endMs}) => ({
        startMs: Math.max(start, startMs),
        endMs: Math.min(end, endMs),
      })),
  })
  const result = {
    pelvis: full.pelvis,
    left: cut(full.left),
    right: cut(full.right),
  }
  if (trims.size >= 16) trims.delete(trims.keys().next().value!)
  trims.set(key, result)
  return result
}
