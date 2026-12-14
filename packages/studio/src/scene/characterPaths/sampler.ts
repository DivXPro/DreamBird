import type {Vector3} from 'three'
import {buildPathSampler} from '../pathModel'
import type {PathPointEntry, PathTransform, Vec3Like} from '../pathModel'

export type CharacterPathForward = Pick<Vec3Like, 'x' | 'z'>

export type CharacterPathSample = {
  position: Vector3
  tangent: Vector3
  up: Vector3
  tilt: number
  yaw: number | undefined
  distance: number
  totalLength: number
}

function tangentYaw(
  tangent: Vector3,
  forward: CharacterPathForward,
): number | undefined {
  if (Math.hypot(tangent.x, tangent.z) <= tangent.length() * 1e-8) {
    return undefined
  }
  return Math.atan2(tangent.x, tangent.z) - Math.atan2(forward.x, forward.z)
}

export function buildCharacterPathSampler(
  points: readonly PathPointEntry[],
  transform: PathTransform,
) {
  const sampler = buildPathSampler(points, transform)
  if (!sampler) return null

  return {
    sample(
      progress: number,
      forward?: CharacterPathForward,
    ): CharacterPathSample {
      const sample = sampler.sample(progress / 100)
      return {
        ...sample,
        yaw: forward ? tangentYaw(sample.tangent, forward) : undefined,
        totalLength: sampler.totalLength,
      }
    },
  }
}
