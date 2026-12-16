import type {AnimationClip, Object3D} from 'three'
import {measureSourceMotion, type MotionFeatures} from '../rootMotion/analyze'
import type {AnimationEntry} from './types'

export const motionSummaryVersion = 2
type Source = Pick<AnimationEntry, 'contentHash' | 'rig'>

/** Root motion of the original asset, independent of target rig and strip edits.
 * Times in seconds, lengths in meters, speed in m/s and signed yaw in radians. */
export type MotionSummary = Readonly<{
  version: typeof motionSummaryVersion
  fingerprint: string
  duration: number
  status:
    | 'ready'
    | 'missingRoot'
    | 'invalidTransform'
    | 'unknownUnits'
    | 'invalid'
  kind: MotionFeatures['kind'] | 'unknown'
  horizontal: boolean
  vertical: boolean
  turning: boolean
  boneName?: string
  distance?: number
  displacement?: number
  speed?: number
  yaw?: number
}>

// The library stores one clip per blob. Playback always uses animations[0].
// Alias names, entry IDs, target skeletons and placement scales are irrelevant.
export function motionFingerprint({contentHash, rig}: Source): string {
  return JSON.stringify([motionSummaryVersion, contentHash, 0, rig])
}

export function storedMotionSummary(
  entry: AnimationEntry,
): MotionSummary | undefined {
  const summary = entry.motionSummary
  if (
    summary?.version === motionSummaryVersion &&
    summary.fingerprint === motionFingerprint(entry)
  )
    return summary
}

export function summarizeMotion(
  entry: Source,
  model: Object3D,
  clip: AnimationClip | undefined,
  meters = true,
): MotionSummary {
  return {
    ...measureMotion(model, clip, meters),
    fingerprint: motionFingerprint(entry),
  }
}

// Imports know the blob hash only after serializing the clip, but must sample
// the rig before the model exporter changes its scale.
export function measureMotion(
  model: Object3D,
  clip: AnimationClip | undefined,
  meters: boolean,
): Omit<MotionSummary, 'fingerprint'> {
  const duration =
    clip && Number.isFinite(clip.duration) && clip.duration > 0
      ? clip.duration
      : 0
  const source = {version: motionSummaryVersion, duration} as const
  const unknown: Omit<MotionSummary, 'fingerprint'> = {
    ...source,
    status: 'invalid',
    kind: 'unknown',
    horizontal: false,
    vertical: false,
    turning: false,
  }
  if (!clip || !duration) return unknown
  const rig = model.getObjectByName('AnimationRig')
  // A standalone AnimationRig omits the source model's ancestor transforms.
  // Legacy exports without a scale tag can contain centimeter tracks. Ordinary
  // glTF scenes retain those transforms and use meters by specification.
  const scale = rig
    ? rig.userData.animationMetersPerUnit
    : meters
      ? 1
      : undefined
  const calibrated =
    typeof scale === 'number' && Number.isFinite(scale) && scale > 0
  try {
    const motion = measureSourceMotion(model, clip, rig, calibrated ? scale : 1)
    if (!motion) return {...unknown, status: 'missingRoot'}
    if (motion === 'invalidTransform') return {...unknown, status: motion}
    if (!calibrated)
      return {...unknown, status: 'unknownUnits', boneName: motion.boneName}
    const speed = motion.distance / duration
    if (
      ![motion.distance, motion.displacement, motion.yaw, speed].every(
        Number.isFinite,
      )
    )
      return unknown
    return {...source, ...motion, speed, status: 'ready'}
  } catch {
    // Third-party assets can have unsupported track bindings. A failed
    // optional analysis must never prevent importing or listing the clip.
    return unknown
  }
}
