import {Quaternion, Vector3} from 'three'
import type {PoseEntry} from '../assetLibrary/types'
import type {BoneIdentity, BoneMappingPreview} from './boneMapping'
import {ensure} from './domainPipe'
import {readAnchorClip} from './readAnchorClip'

// Express the local motion relative to the source bind pose, rotate that
// delta into the destination parent's frame, then restore its bind pose.
// Affine transforms also preserve STEP, SLERP and cubic interpolation.
// Tangents only receive the linear part, never normalization or translation.
function converter(from: BoneIdentity, to: BoneIdentity, meters?: number) {
  const basis = new Quaternion()
    .fromArray(to.parentRotation)
    .invert()
    .multiply(new Quaternion().fromArray(from.parentRotation))
  const post = new Quaternion()
    .fromArray(from.rotation)
    .invert()
    .multiply(basis.clone().invert())
    .multiply(new Quaternion().fromArray(to.rotation))
  const sourceScale =
    meters && Number.isFinite(meters) && meters > 0
      ? new Vector3().setScalar(meters)
      : new Vector3().fromArray(from.parentScale)
  const targetScale = new Vector3().fromArray(to.parentScale)
  const sourceBind = new Vector3().fromArray(from.position)
  const targetBind = new Vector3().fromArray(to.position)
  const ratio = new Vector3()
    .fromArray(to.scale)
    .divide(new Vector3().fromArray(from.scale))
  const q = new Quaternion()
  const v = new Vector3()
  return (
    data: ArrayLike<number>,
    offset: number,
    property: string,
    tangent = false,
  ) => {
    if (property === 'quaternion') {
      q.fromArray(data, offset).premultiply(basis).multiply(post)
      if (!tangent) q.normalize()
      return q
    }
    v.fromArray(data, offset)
    if (property === 'scale') return v.multiply(ratio)
    if (!tangent) v.sub(sourceBind)
    v.multiply(sourceScale).applyQuaternion(basis).divide(targetScale)
    if (!tangent) v.add(targetBind)
    return v
  }
}
export function retargetClip(
  gltf: any,
  binary: Uint8Array,
  preview: BoneMappingPreview,
) {
  const {source, target, pairs} = preview
  const clip = readAnchorClip(
    gltf,
    binary,
    new Map(source.bones.map((b) => [b.node, b.binding])),
  )
  const sources = new Map(source.bones.map((b) => [b.binding, b]))
  const targets = new Map(target.bones.map((b) => [b.id, b]))
  const meters = gltf.nodes.find(
    (n: {name?: string}) => n.name === 'AnimationRig',
  )?.extras?.animationMetersPerUnit
  for (const track of clip.tracks) {
    const [name, property] = track.name.split('.')
    const from = sources.get(name)
    const to = from && targets.get(pairs[from.id])
    ensure(from && to, 'Unmapped animation channel')
    track.name = to.binding + '.' + property
    const convert = converter(from, to, meters)
    const size = property === 'quaternion' ? 4 : 3
    const cubic = track.getValueSize() === size * 3
    for (let i = 0; i < track.values.length; i += size) {
      const tangent = cubic && (i / size) % 3 !== 1
      convert(track.values, i, property, tangent).toArray(track.values, i)
    }
    ensure(track.values.every(Number.isFinite), 'Invalid retargeted transform')
  }
  return clip
}

export function retargetPose(
  entry: PoseEntry,
  {source, target, pairs}: BoneMappingPreview,
) {
  const bones: PoseEntry['bones'] = {}
  const targets = new Map(target.bones.map((b) => [b.id, b]))
  for (const from of source.bones) {
    const authored = entry.bones[from.name]
    if (!authored) continue
    const to = targets.get(pairs[from.id])
    ensure(to, 'Unmapped pose joint')
    const convert = converter(from, to)
    // Old pose JSON without rest coordinates represents absolute local TRS.
    const joint: PoseEntry['bones'][string] = {}
    if (authored.rotation)
      joint.rotation =
        entry.coordinateSystem?.space === 'skeleton'
          ? (convert(authored.rotation, 0, 'quaternion').toArray() as [
              number,
              number,
              number,
              number,
            ])
          : [...authored.rotation]
    if (authored.position)
      joint.position =
        entry.coordinateSystem?.space === 'skeleton'
          ? (convert(authored.position, 0, 'position').toArray() as [
              number,
              number,
              number,
            ])
          : [...authored.position]
    bones[to.binding] = joint
  }
  return bones
}
