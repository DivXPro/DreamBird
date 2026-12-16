import {Quaternion, Vector3} from 'three'

export type BonePoseTransform = {
  position?: Vector3
  quaternion?: Quaternion
  scale?: Vector3
}

export type BonePose = ReadonlyMap<string, BonePoseTransform>

export type PoseSample = {
  pose: BonePose
  weight: number
  blend?: 'replace' | 'additive'
  reference?: BonePose
}

function cloneTransform(transform: BonePoseTransform): BonePoseTransform {
  return {
    position: transform.position?.clone(),
    quaternion: transform.quaternion?.clone(),
    scale: transform.scale?.clone(),
  }
}

function replaceVector(
  current: Vector3,
  sample: Vector3,
  weight: number,
): void {
  if (weight >= 1) current.copy(sample)
  else current.lerp(sample, weight)
}

export function replacePoseTransform(
  current: BonePoseTransform,
  sample: BonePoseTransform,
  weight: number,
): void {
  if (sample.position) {
    if (current.position)
      replaceVector(current.position, sample.position, weight)
    else current.position = sample.position.clone()
  }
  if (sample.quaternion) {
    if (!current.quaternion) current.quaternion = sample.quaternion.clone()
    else if (weight >= 1) current.quaternion.copy(sample.quaternion)
    else current.quaternion.slerp(sample.quaternion, weight)
  }
  if (sample.scale) {
    if (current.scale) replaceVector(current.scale, sample.scale, weight)
    else current.scale = sample.scale.clone()
  }
}

const identity = new Quaternion()
const delta = new Quaternion()
const step = new Quaternion()
const zero = new Vector3()
const one = new Vector3(1, 1, 1)
const difference = new Vector3()

/** Add local offsets from the trimmed first frame. Scale uses differences,
 * so a zero reference component never needs division. */
export function addPoseTransform(
  current: BonePoseTransform,
  sample: BonePoseTransform,
  reference: BonePoseTransform | undefined,
  weight: number,
) {
  if (sample.position) {
    const position = (current.position ??= zero.clone())
    position.addScaledVector(
      difference.subVectors(sample.position, reference?.position ?? zero),
      weight,
    )
  }
  if (sample.scale) {
    const scale = (current.scale ??= one.clone())
    scale.addScaledVector(
      difference.subVectors(sample.scale, reference?.scale ?? one),
      weight,
    )
  }
  if (sample.quaternion) {
    const quaternion = (current.quaternion ??= identity.clone())
    delta
      .copy(reference?.quaternion ?? identity)
      .invert()
      .multiply(sample.quaternion)
      .normalize()
    quaternion
      .multiply(step.slerpQuaternions(identity, delta, weight))
      .normalize()
  }
}

export function composePose(
  base: BonePose,
  samples: readonly PoseSample[],
): BonePose {
  const result = new Map<string, BonePoseTransform>()
  for (const [name, transform] of base) {
    result.set(name, cloneTransform(transform))
  }
  for (const sample of samples) {
    if (!Number.isFinite(sample.weight)) {
      throw new Error('Invalid animation sample weight')
    }
    if (sample.weight <= 0) continue
    const weight = Math.min(1, sample.weight)
    for (const [name, transform] of sample.pose) {
      let current = result.get(name)
      if (!current) result.set(name, (current = {}))
      if (sample.blend === 'additive')
        addPoseTransform(
          current,
          transform,
          sample.reference?.get(name),
          weight,
        )
      else replacePoseTransform(current, transform, weight)
    }
  }
  return result
}
