import {FootPlacementModifier, SkeletonRig} from '@dreamerbird/threeik'
import type {FootPlacementTarget} from '@dreamerbird/threeik'
import type {ISheetObject} from '@dreamerbird/core'
import {Group, Matrix4, Quaternion, Vector3} from 'three'
import type {AnimationClip, Bone, Object3D} from 'three'
import {sampleObjectActions} from '../animationStrips/actionSampling'
import type {
  AnimationTrackState,
  AnimationStrip,
} from '../animationStrips/model'
import {evaluateCharacterPathAt} from '../characterPaths'
import type {CharacterPathEvaluation} from '../characterPaths'
import {sampleProgress, type ProgressKey} from '../characterPaths/progress'
import {readFollowPathInfluence} from '../followPath'
import {createPlacementTransform} from '../placementTransform'
import {analyzeFootContacts, type FootTrack} from './contacts'
import {evaluateRootMotion, type RootMotionFrame} from './evaluate'
import {footPlant} from './plant'
import {groundAt} from './ground'
import {defaultFootPlacement} from './types'

const up = new Vector3(0, 1, 0)
type Keyed = Parameters<ReturnType<typeof createPlacementTransform>>[9]
type Values = Parameters<ReturnType<typeof createPlacementTransform>>[1]
export type FootPass = (
  actor: Group,
  surfaces: ReadonlySet<Object3D>,
  keyed: Keyed,
) => void

/** Sample placement keys at touchdown without changing the sequence playhead. */
function atContact(
  object: ISheetObject<any>,
  values: Values,
  timeMs: number,
): Values {
  const result = {...values}
  const at = (pointer: any, current: number) => {
    const keys = object.sheet.sequence.getKeyframes(pointer)
    if (!keys.length) return current
    const last = keys[keys.length - 1]!.position
    if (!last || keys.length === 1) return Number(keys[0]!.value)
    const curve: ProgressKey[] = keys.map((k) => ({
      time: k.position / last,
      value: Number(k.value),
      handles: k.handles,
      interpolation: !k.connectedRight || k.type === 'hold' ? 'hold' : 'bezier',
    }))
    const time = timeMs / (1000 * last)
    return time <= curve[0]!.time
      ? curve[0]!.value
      : sampleProgress(curve, time)
  }
  for (const key of ['position', 'rotation', 'scale'] as const) {
    const value = values[key]
    if (value) {
      const prop = object.props[key]
      result[key] = {
        x: at(prop.x, value.x),
        y: at(prop.y, value.y),
        z: at(prop.z, value.z),
      }
    }
  }
  for (const key of [
    'characterPathInfluence',
    'characterPathOffset',
  ] as const) {
    const value = values[key]
    if (typeof value === 'number') result[key] = at(object.props[key], value)
  }
  return result
}

type Frame = {
  model: Object3D
  object?: ISheetObject<any>
  values: Values
  supportsOrientation: boolean
  modelScale: number
  state: Extract<AnimationTrackState, {kind: 'tracks'}>
  motion: RootMotionFrame
  timeMs: number
  path?: CharacterPathEvaluation
  clipFor: (id: string) => AnimationClip | undefined
}

function createRig(root: Object3D, pelvis: string) {
  const rig = new SkeletonRig(root)
  const modifier = new FootPlacementModifier(pelvis)
  rig.addModifier(modifier)
  return {rig, modifier}
}
const rigs = new WeakMap<Object3D, ReturnType<typeof createRig>>()

function solve(
  model: Object3D,
  pelvis: string,
  targets: FootPlacementTarget[],
  maxOffset: number,
) {
  if (!targets.length) return
  const hips = model.getObjectByName(pelvis)
  if (!hips) return
  let root = hips
  while ((root.parent as Bone | null)?.isBone) root = root.parent!
  let solver = rigs.get(hips)
  if (!solver) rigs.set(hips, (solver = createRig(root, pelvis)))
  solver.modifier.setTargets(targets, maxOffset)
  solver.rig.solveSample()
}

/** A contact anchor is evaluated in the same placement, path and trimmed
 * source coordinates as the visible frame. No scene objects are repositioned. */
function anchor(
  frame: Frame,
  actor: Group,
  keyed: Keyed,
  strip: AnimationStrip,
  foot: FootTrack,
  timeMs: number,
) {
  const {
    model,
    object,
    state,
    values,
    clipFor,
    modelScale,
    supportsOrientation,
  } = frame
  const props = object ? atContact(object, values, timeMs) : values
  const influence = readFollowPathInfluence(props.characterPathInfluence)
  const path =
    object && influence > 0 && props.characterPathClips
      ? evaluateCharacterPathAt(
          object.sheet,
          props,
          timeMs,
          undefined,
          supportsOrientation,
        )
      : undefined
  const motion = evaluateRootMotion(
    model,
    state.document,
    clipFor,
    timeMs,
    path,
    modelScale * Math.abs(props.scale?.x ?? 1),
  )
  const sample = motion?.samples.get(strip)
  if (!sample) return
  const group = new Group()
  group.rotation.order = actor.rotation.order
  createPlacementTransform()(
    group,
    props,
    sampleObjectActions(state, timeMs),
    path,
    influence,
    supportsOrientation,
    false,
    motion,
    modelScale,
    keyed,
  )
  const transform = group.matrixWorld
  if (actor.parent) transform.premultiply(actor.parent.matrixWorld)
  const pose = foot.sampleAnkle(sample.sourceMs)
  sample.analysis.correctModelPoint(
    pose.position,
    pose.rotation,
    sample.sourceMs,
  )
  pose.position.multiplyScalar(modelScale).applyMatrix4(transform)
  pose.rotation
    .premultiply(
      new Quaternion().setFromRotationMatrix(
        new Matrix4().extractRotation(transform),
      ),
    )
    .normalize()
  return pose
}

export function prepareFootPass(frame: Frame): FootPass | undefined {
  const {model, motion, path, modelScale, values, timeMs} = frame
  const strip = motion.footOwner
  const configured = strip?.rootMotion?.footPlacement
  if (
    !strip ||
    !configured ||
    configured.mode === 'off' ||
    configured.strength === 0
  )
    return
  const clip = frame.clipFor(strip.assetId)
  const sample = motion.samples.get(strip)
  if (!clip || !sample) return
  const contacts = analyzeFootContacts(model, clip, strip)
  if (!contacts) return
  const settings = {...defaultFootPlacement, ...configured}
  const scale = modelScale * Math.abs(values.scale?.x ?? 1)
  return (actor, surfaces, keyed) => {
    const targets: FootPlacementTarget[] = []
    const worldScale =
      (modelScale * actor.getWorldScale(new Vector3()).length()) / Math.sqrt(3)
    if (!(worldScale > 1e-7)) return
    for (const foot of [contacts.left, contacts.right]) {
      const plant = footPlant(
        foot,
        strip,
        sample,
        timeMs,
        path,
        scale,
        settings.blendMs,
      )
      if (!plant) continue
      const joint = model.getObjectByName(foot.ankle)
      if (!joint) continue
      const locked =
        settings.mode === 'lock'
          ? anchor(frame, actor, keyed, strip, foot, plant.anchorMs)
          : undefined
      const position = locked?.position ?? joint.getWorldPosition(new Vector3())
      const surface = groundAt(
        position,
        settings.groundHeight,
        actor,
        settings.surface === 'scene' ? surfaces : undefined,
      )
      position.y = surface.height + foot.soleHeight * worldScale
      const rotation =
        locked?.rotation ?? joint.getWorldQuaternion(new Quaternion())
      rotation.premultiply(
        new Quaternion().setFromUnitVectors(up, surface.normal),
      )
      targets.push({
        hip: foot.hip,
        knee: foot.knee,
        ankle: foot.ankle,
        position,
        rotation,
        weight: plant.weight * settings.strength,
      })
    }
    solve(model, contacts.pelvis, targets, settings.maxPelvisOffset)
  }
}
