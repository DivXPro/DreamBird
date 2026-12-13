import type {Quaternion, Vector3} from 'three'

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
    if (sample.blend && sample.blend !== 'replace') {
      throw new Error(`Unsupported animation blend mode: ${sample.blend}`)
    }
    const weight = Math.min(1, sample.weight)
    for (const [name, transform] of sample.pose) {
      let current = result.get(name)
      if (!current) result.set(name, (current = {}))
      replacePoseTransform(current, transform, weight)
    }
  }
  return result
}
