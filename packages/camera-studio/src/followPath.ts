import {Euler, Matrix4, Quaternion, Vector3} from 'three'
import type {Vec3Like} from './pathModel'

type PathFrame = {
  position: Vector3
  tangent: Vector3
  up?: Vector3
  tilt: number
}

export type ShotCameraPathValues = {
  position?: Vec3Like
  rotation?: Vec3Like
  pathKey?: string
  pathProgressMode?: string
  pathProgress?: number
  pathOffset?: number
  pathInfluence?: number
  pathOrient?: boolean
  pathTilt?: boolean
  pathRoll?: number
}

type ShotCameraPathSample = {
  frame: PathFrame
  position: Vector3
  influence: number
}

const origin = new Vector3()
const axisY = new Vector3(0, 1, 0)
const axisZ = new Vector3(0, 0, 1)
const radiansPerDegree = Math.PI / 180
const fullTurn = 2 * Math.PI

function blendPathRotation(
  base: Quaternion,
  target: Quaternion,
  influence: number,
): Quaternion {
  if (influence === 0) return base
  if (influence === 1) return base.copy(target)
  const relative = base.clone().invert().multiply(target)
  const {x, y, z, w} = relative
  const magnitude = Math.hypot(x, y, z)
  if (magnitude <= Number.EPSILON) return base
  const dominant =
    Math.abs(x) >= Math.abs(y) && Math.abs(x) >= Math.abs(z)
      ? x
      : Math.abs(y) >= Math.abs(z)
        ? y
        : z
  const sign = dominant < 0 ? -1 : 1
  const angle = 2 * Math.atan2(magnitude, sign * w)
  // 在半转附近连续切换旋转分支，其他角度沿最短弧混合。
  const transition = (Math.PI / 3) * (1 - influence)
  const proximity = Math.max(0, Math.min(1, (angle - Math.PI) / transition))
  const gain = proximity * proximity * (3 - 2 * proximity)
  const offset = (angle - fullTurn * gain) * influence
  const axis = new Vector3(x, y, z).multiplyScalar(sign / magnitude)
  return base.multiply(relative.setFromAxisAngle(axis, offset))
}

export function readFollowPathInfluence(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value)
    ? Math.min(1, Math.max(0, value))
    : 1
}

export function resolveFollowPathProgress(
  progress: number,
  offset: number | undefined,
): number {
  return (
    (Number.isFinite(progress) ? progress : 0) +
    (offset !== undefined && Number.isFinite(offset) ? offset : 0)
  )
}

export function sampleShotCameraPath(
  sample: (progress: number) => PathFrame | null,
  sharedProgress: number,
  values: ShotCameraPathValues,
): ShotCameraPathSample | null {
  const influence = readFollowPathInfluence(values.pathInfluence)
  if (influence === 0) return null
  const progress =
    values.pathProgressMode === 'independent'
      ? values.pathProgress ?? 0
      : sharedProgress
  const frame = sample(resolveFollowPathProgress(progress, values.pathOffset))
  if (!frame) return null
  const {x = 0, y = 0, z = 0} = values.position ?? {}
  const position = new Vector3(x, y, z).lerp(frame.position, influence)
  return {frame, position, influence}
}

export function resolveShotCameraPathOrientation(
  values: ShotCameraPathValues,
  path: ShotCameraPathSample | null,
  position: Vector3,
  up: Vector3,
  aim: Vector3 | null,
): Quaternion | null {
  const roll = path ? (values.pathRoll ?? 0) * radiansPerDegree : 0
  if (aim) {
    const rotation = new Quaternion().setFromRotationMatrix(
      new Matrix4().lookAt(position, aim, up),
    )
    return rotation.multiply(
      new Quaternion().setFromAxisAngle(axisZ, roll * (path?.influence ?? 0)),
    )
  }

  const tangent = path && values.pathOrient ? path.frame.tangent : null
  const followsTangent = tangent && tangent.lengthSq() > 0
  if (!path || (!followsTangent && roll === 0)) return null

  const {x = 0, y = 0, z = 0} = values.rotation ?? {}
  const base = new Quaternion().setFromEuler(new Euler(x, y, z))
  if (!followsTangent) {
    return base.multiply(
      new Quaternion().setFromAxisAngle(axisZ, roll * path.influence),
    )
  }
  const tilt = values.pathTilt ?? true ? path.frame.tilt : 0
  const rotation = new Quaternion().setFromRotationMatrix(
    new Matrix4().lookAt(origin, tangent, path.frame.up ?? up),
  )
  return blendPathRotation(base, rotation, path.influence).multiply(
    new Quaternion().setFromAxisAngle(axisZ, (tilt + roll) * path.influence),
  )
}

export function applyCharacterFollowPath(
  transform: {position: Vector3; quaternion: Quaternion},
  path: PathFrame & {orient: boolean; yaw: number | undefined},
  influence: number,
  followTilt: boolean,
): void {
  transform.position.lerp(path.position, influence)
  if (!path.orient) return
  if (!followTilt) {
    if (path.yaw !== undefined) {
      blendPathRotation(
        transform.quaternion,
        new Quaternion().setFromAxisAngle(axisY, path.yaw),
        influence,
      )
    }
    return
  }

  if (path.tangent.lengthSq() === 0) return
  const rotation = new Quaternion()
    .setFromRotationMatrix(
      new Matrix4().lookAt(path.tangent, origin, path.up ?? axisY),
    )
    .multiply(new Quaternion().setFromAxisAngle(axisZ, path.tilt))
  blendPathRotation(transform.quaternion, rotation, influence)
}
