import {boneMaskWeight} from '../animationStrips/boneMask'
import type {reportMissedGround} from './registry'
import type {FootPlacementTarget} from '@dreamerbird/threeik'
import {Matrix4, Quaternion, Vector3} from 'three'
import type {Group, Bone, Object3D} from 'three'
import type {AnimationStrip} from '../animationStrips/model'
import {
  type samplePlacementAt,
  type Keyed,
  type PlacementSource,
} from './placementSample'
import type {CharacterPathEvaluation} from '../characterPaths'
import {analyzeFootContacts, type FootTrack} from './contactAnalysis'
import type {RootMotionFrame} from './evaluate'
import {footPlant} from './plant'
import {groundAt, type SurfaceSamplers} from './ground'
import {defaultFootPlacement} from './types'

type IK = typeof import('@dreamerbird/threeik')
const up = new Vector3(0, 1, 0)
export type FootPass = (
  actor: Group,
  surfaces: ReadonlySet<Object3D>,
  keyed: Keyed,
  samplers?: SurfaceSamplers,
) => void

export type FootFrame = PlacementSource & {
  exporting?: boolean
  motion: RootMotionFrame
  timeMs: number
  path?: CharacterPathEvaluation
}

function createRig(
  {SkeletonRig, FootPlacementModifier}: IK,
  root: Object3D,
  pelvis: string,
) {
  const rig = new SkeletonRig(root)
  const modifier = new FootPlacementModifier(pelvis)
  rig.addModifier(modifier)
  return {rig, modifier}
}
const rigs = new WeakMap<Object3D, ReturnType<typeof createRig>>()

function solve(
  ik: IK,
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
  if (!solver) rigs.set(hips, (solver = createRig(ik, root, pelvis)))
  solver.modifier.setTargets(targets, maxOffset)
  solver.rig.solveSample()
}

/** A contact anchor is evaluated in the same placement, path and trimmed
 * source coordinates as the visible frame. No scene objects are repositioned. */
function anchor(
  frame: FootFrame,
  placement: typeof samplePlacementAt,
  actor: Group,
  keyed: Keyed,
  strip: AnimationStrip,
  foot: FootTrack,
  timeMs: number,
) {
  const {transform, motion} = placement(frame, actor, keyed, timeMs)
  const sample = motion?.samples.get(strip)
  if (!sample) return
  const {modelScale} = frame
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

export function prepareFootSolver(
  ik: IK,
  frame: FootFrame,
  placement: typeof samplePlacementAt,
  report?: typeof reportMissedGround,
): FootPass | undefined {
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
  const contacts = analyzeFootContacts(ik.suggestBoneMap, model, clip, strip)
  if (!contacts) return
  const settings = {...defaultFootPlacement, ...configured}
  const scale = modelScale * Math.abs(values.scale?.x ?? 1)
  return (actor, surfaces, keyed, samplers) => {
    const targets: FootPlacementTarget[] = []
    const worldScale =
      (modelScale * actor.getWorldScale(new Vector3()).length()) / Math.sqrt(3)
    if (!(worldScale > 1e-7)) return
    let missed = false
    for (const foot of [contacts.left, contacts.right]) {
      // IK rotates the whole chain. Do not let a partial mask move an
      // excluded joint, or multiply equal per-bone weights repeatedly.
      const rootMask = boneMaskWeight(
        model,
        strip.mask,
        sample.analysis.boneName,
      )
      const chainMask = Math.min(
        rootMask,
        boneMaskWeight(model, strip.mask, foot.hip),
        boneMaskWeight(model, strip.mask, foot.knee),
        boneMaskWeight(model, strip.mask, foot.ankle),
      )
      if (chainMask === 0) continue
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
          ? anchor(frame, placement, actor, keyed, strip, foot, plant.anchorMs)
          : undefined
      const position = locked?.position ?? joint.getWorldPosition(new Vector3())
      const surface = groundAt(
        position,
        settings.groundHeight,
        actor,
        settings.surface === 'scene' ? surfaces : undefined,
        locked && settings.lockSpace === 'surface' && samplers
          ? {samplers, timeMs: plant.anchorMs}
          : undefined,
      )
      if (surface.point) position.copy(surface.point)
      else if (settings.surface === 'scene' && plant.weight > 0) missed = true
      position.y = surface.height + foot.soleHeight * worldScale
      const rotation =
        locked?.rotation ?? joint.getWorldQuaternion(new Quaternion())
      rotation.premultiply(
        surface.rotation ??
          new Quaternion().setFromUnitVectors(up, surface.normal),
      )
      targets.push({
        hip: foot.hip,
        knee: foot.knee,
        ankle: foot.ankle,
        position,
        rotation,
        weight:
          plant.weight *
          settings.strength *
          (sample.weight ?? rootMask) *
          (chainMask / rootMask),
      })
    }
    if (!frame.exporting && frame.object && settings.surface === 'scene')
      report?.(frame.object, strip, timeMs, missed)
    solve(
      ik,
      model,
      contacts.pelvis,
      targets,
      settings.maxPelvisOffset *
        boneMaskWeight(model, strip.mask, contacts.pelvis),
    )
  }
}
