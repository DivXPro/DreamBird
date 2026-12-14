import {
  AnimationMixer,
  Matrix4,
  PropertyBinding,
  Quaternion,
  Vector3,
} from 'three'
import type {AnimationClip, Bone, Object3D, SkinnedMesh} from 'three'
import {captureRestCoordinates} from '../poseMode/poseCoordinates'
import {capturePose} from './pose'
import type {PoseEntry} from './types'

/** Read the bind transforms without modifying the loaded pose or its mesh. */
function bindCoordinates(
  root: Object3D,
): PoseEntry['coordinateSystem'] | undefined {
  root.updateWorldMatrix(true, true)
  const bindMatrices = new Map<Object3D, Matrix4>()
  root.traverse((object) => {
    const mesh = object as SkinnedMesh
    if (!mesh.isSkinnedMesh || !mesh.skeleton) return
    mesh.skeleton.bones.forEach((bone, index) => {
      const inverse = mesh.skeleton.boneInverses[index]
      if (inverse && !bindMatrices.has(bone))
        bindMatrices.set(bone, inverse.clone().invert())
    })
  })
  if (!bindMatrices.size) return undefined

  const worldMatrices = new Map<Object3D, Matrix4>()
  const worldAtBind = (node: Object3D): Matrix4 => {
    const cached = worldMatrices.get(node)
    if (cached) return cached
    const matrix =
      bindMatrices.get(node)?.clone() ??
      (node.parent
        ? worldAtBind(node.parent).clone().multiply(node.matrix)
        : node.matrix.clone())
    worldMatrices.set(node, matrix)
    return matrix
  }
  const placementInverse = root.parent
    ? worldAtBind(root.parent).clone().invert()
    : new Matrix4()
  const bones: Extract<
    NonNullable<PoseEntry['coordinateSystem']>,
    {space: 'skeleton'}
  >['bones'] = {}
  root.traverse((object) => {
    if (!(object as Bone).isBone) return
    let ancestor = object.parent
    while (ancestor && ancestor !== root.parent && !(ancestor as Bone).isBone)
      ancestor = ancestor.parent
    const parentWorld = object.parent
      ? worldAtBind(object.parent)
      : new Matrix4()
    const local = parentWorld.clone().invert().multiply(worldAtBind(object))
    const position = new Vector3()
    const rotation = new Quaternion()
    local.decompose(position, rotation, new Vector3())
    const parentRotation = new Quaternion()
    placementInverse
      .clone()
      .multiply(parentWorld)
      .decompose(new Vector3(), parentRotation, new Vector3())
    bones[object.name] = {
      parent: ancestor && ancestor !== root.parent ? ancestor.name : null,
      rotation: rotation.normalize().toArray(),
      position: position.toArray(),
      parentRotation: parentRotation.normalize().toArray(),
    }
  })
  return {version: 1, space: 'skeleton', bones}
}

/** Extract only channels authored by the first animation. */
export function animatedPoseChannels(
  root: Object3D,
  clip: AnimationClip,
): Map<Object3D, Set<'rotation' | 'position'>> {
  const channels = new Map<Object3D, Set<'rotation' | 'position'>>()
  for (const track of clip.tracks) {
    let parsed: ReturnType<typeof PropertyBinding.parseTrackName>
    try {
      parsed = PropertyBinding.parseTrackName(track.name)
    } catch {
      continue
    }
    if (
      parsed.propertyIndex !== undefined ||
      (parsed.objectName && parsed.objectName !== 'bones')
    )
      continue
    const property =
      parsed.propertyName === 'quaternion'
        ? 'rotation'
        : parsed.propertyName === 'position'
          ? 'position'
          : undefined
    if (!property) continue
    const name =
      parsed.objectName === 'bones' ? parsed.objectIndex : parsed.nodeName
    if (typeof name !== 'string' || !name) continue
    const object = root.getObjectByName(name)
    if (!object) continue
    const properties =
      channels.get(object) ?? new Set<'rotation' | 'position'>()
    properties.add(property)
    channels.set(object, properties)
  }
  return channels
}

export function extractGlbPose(
  root: Object3D,
  animations: AnimationClip[],
  animationNodes = false,
): Pick<PoseEntry, 'bones' | 'coordinateSystem'> {
  const clip = animations[0]
  // Animation-only nodes do not provide a reliable bind pose.
  const coordinateSystem = animationNodes
    ? undefined
    : bindCoordinates(root) ?? (clip ? captureRestCoordinates(root) : undefined)
  if (!clip)
    return {
      bones: capturePose(root),
      ...(coordinateSystem && {coordinateSystem}),
    }

  const channels = animatedPoseChannels(root, clip)
  const mixer = new AnimationMixer(root)
  mixer.clipAction(clip).play()
  mixer.setTime(0)
  const bones: PoseEntry['bones'] = {}
  for (const [object, properties] of channels) {
    if (!animationNodes && !(object as Bone).isBone) continue
    bones[object.name] = {
      ...(properties.has('rotation') && {
        rotation: object.quaternion.toArray() as [
          number,
          number,
          number,
          number,
        ],
      }),
      ...(properties.has('position') && {
        position: object.position.toArray() as [number, number, number],
      }),
    }
  }
  mixer.stopAllAction()
  return {bones, ...(coordinateSystem && {coordinateSystem})}
}
