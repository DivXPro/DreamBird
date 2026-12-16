import {suggestBoneMap} from '@dreamerbird/threeik'
import {MathUtils, Quaternion, Vector3} from 'three'
import type {Object3D} from 'three'
import type {captureRestCoordinates} from './poseCoordinates'
import type {PoseBones} from './poseOverride'

export type MirrorDirection = 'swap' | 'leftToRight' | 'rightToLeft'
type Rest = ReturnType<typeof captureRestCoordinates>['bones']

/** Conservative rotation envelopes, in degrees relative to each local bind
 * rotation. No axis assumptions about the imported skeleton's bone roll. */
export function maxJointAngle(id: string): number {
  if (id === 'hips' || /^arm[LR]:root$/.test(id)) return 180
  if (id.endsWith(':elbow')) return id.startsWith('arm') ? 155 : 150
  if (id.endsWith(':clavicle')) return 55
  if (id.endsWith(':root')) return 135
  if (/^arm[LR]$/.test(id)) return 95
  if (/^leg[LR]$/.test(id)) return 75
  if (id === 'head') return 85
  if (id === 'neck') return 60
  return 50
}

export function limitJoint(bone: Object3D, bind: Quaternion, degrees: number) {
  const angle = bind.angleTo(bone.quaternion)
  const max = MathUtils.degToRad(degrees)
  if (angle > max) bone.quaternion.slerp(bind, 1 - max / angle).normalize()
}

/** Reflect *changes* in placement space. Copying local rotations directly
 * breaks on asymmetric bind rotations and can reverse the bend of a limb.
 * Return only authored channels so partial presets stay partial. */
export function mirrorPoseBones(
  bones: PoseBones,
  rest: Rest,
  direction: MirrorDirection,
): PoseBones | null {
  const {map, coverage} = suggestBoneMap(Object.keys(rest))
  if (coverage < 1) return null
  const thigh = (side: string) => {
    const joint = rest[map.findModelBone(side + 'UpperLeg')!]
    return new Vector3()
      .fromArray(joint.position)
      .applyQuaternion(new Quaternion().fromArray(joint.parentRotation))
  }
  const normal = thigh('Left').sub(thigh('Right')).normalize()
  if (!normal.lengthSq()) normal.set(1, 0, 0)
  const result: PoseBones = {}
  for (const [name, pose] of Object.entries(bones)) {
    const profile = map.findProfileBone(name)
    if (!profile || !rest[name]) continue
    const side = /^(Left|Right)/.exec(profile)?.[0]
    if (direction === 'leftToRight' && side !== 'Left') continue
    if (direction === 'rightToLeft' && side !== 'Right') continue
    const opposite = side
      ? map.findModelBone(
          profile.replace(side, side === 'Left' ? 'Right' : 'Left'),
        )
      : name
    if (!opposite || !rest[opposite]) continue
    const from = rest[name]
    const to = rest[opposite]
    const parent = new Quaternion().fromArray(from.parentRotation)
    const inverse = new Quaternion().fromArray(to.parentRotation).invert()
    const out: PoseBones[string] = {}
    if (pose.rotation) {
      const delta = new Quaternion()
        .fromArray(pose.rotation)
        .multiply(new Quaternion().fromArray(from.rotation).invert())
      // Rotation axes are axial vectors and reverse sign on reflection.
      const axis = new Vector3(delta.x, delta.y, delta.z)
        .applyQuaternion(parent)
        .reflect(normal)
        .negate()
        .applyQuaternion(inverse)
      out.rotation = new Quaternion(axis.x, axis.y, axis.z, delta.w)
        .multiply(new Quaternion().fromArray(to.rotation))
        .normalize()
        .toArray()
    }
    if (pose.position) {
      out.position = new Vector3()
        .fromArray(pose.position)
        .sub(new Vector3().fromArray(from.position))
        .applyQuaternion(parent)
        .reflect(normal)
        .applyQuaternion(inverse)
        .add(new Vector3().fromArray(to.position))
        .toArray()
    }
    result[opposite] = out
  }
  return Object.keys(result).length ? result : null
}
