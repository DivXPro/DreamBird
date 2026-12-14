import {Quaternion, Vector3} from 'three'
import type {Object3D} from 'three'
import type {PoseCoordinateSystem} from '../assetLibrary/types'
import type {PoseBones} from './poseOverride'

type SkeletonCoordinates = Extract<PoseCoordinateSystem, {space: 'skeleton'}>
type RestBone = SkeletonCoordinates['bones'][string]
const restByModel = new WeakMap<Object3D, SkeletonCoordinates>()

/** Capture before pose or animation is applied. All parent rotations are relative to the placement. */
export function captureRestCoordinates(model: Object3D): SkeletonCoordinates {
  const cached = restByModel.get(model)
  if (cached) return cached
  model.updateWorldMatrix(true, true)
  const placementRotation = new Quaternion()
  model.parent?.getWorldQuaternion(placementRotation)
  const inversePlacement = placementRotation.invert()
  const bones: SkeletonCoordinates['bones'] = {}
  model.traverse((bone) => {
    if (!(bone as {isBone?: boolean}).isBone) return
    let parent = bone.parent
    while (
      parent &&
      parent !== model.parent &&
      !(parent as {isBone?: boolean}).isBone
    )
      parent = parent.parent
    const parentRotation = new Quaternion()
    bone.parent?.getWorldQuaternion(parentRotation)
    parentRotation.premultiply(inversePlacement).normalize()
    bones[bone.name] = {
      parent: parent && parent !== model.parent ? parent.name : null,
      rotation: bone.quaternion.toArray() as RestBone['rotation'],
      position: bone.position.toArray() as RestBone['position'],
      parentRotation: parentRotation.toArray() as RestBone['parentRotation'],
    }
  })
  const result: SkeletonCoordinates = {version: 1, space: 'skeleton', bones}
  restByModel.set(model, result)
  return result
}

export function getRestCoordinates(
  model: Object3D,
): SkeletonCoordinates | undefined {
  return restByModel.get(model)
}

/** Retarget matching bone hierarchies using the source and target rest orientations. */
export function convertSkeletonPose(
  pose: PoseBones,
  source: SkeletonCoordinates,
  target: SkeletonCoordinates,
): PoseBones | null {
  const sourceWorld = new Map<string, Quaternion>()
  const targetWorld = new Map<string, Quaternion>()
  const visiting = new Set<string>()
  const result: PoseBones = {}
  const worldRest = (bone: RestBone) =>
    new Quaternion()
      .fromArray(bone.parentRotation)
      .multiply(new Quaternion().fromArray(bone.rotation))
      .normalize()

  function convert(name: string): boolean {
    if (sourceWorld.has(name)) return true
    if (visiting.has(name)) return false
    const from = source.bones[name]
    const to = target.bones[name]
    if (!from || !to || from.parent !== to.parent) return false
    visiting.add(name)
    const sourceParent = new Quaternion()
      .fromArray(from.parentRotation)
      .normalize()
    const targetParent = new Quaternion()
      .fromArray(to.parentRotation)
      .normalize()
    if (from.parent) {
      if (!convert(from.parent)) return false
      sourceParent.premultiply(
        sourceWorld
          .get(from.parent)!
          .clone()
          .multiply(worldRest(source.bones[from.parent]!).invert()),
      )
      targetParent.premultiply(
        targetWorld
          .get(from.parent)!
          .clone()
          .multiply(worldRest(target.bones[from.parent]!).invert()),
      )
    }
    const sourceLocal = new Quaternion()
      .fromArray(pose[name]?.rotation ?? from.rotation)
      .normalize()
    const sourcePosed = sourceParent.multiply(sourceLocal).normalize()
    const targetPosed = sourcePosed
      .clone()
      .multiply(worldRest(from).invert())
      .multiply(worldRest(to))
      .normalize()
    sourceWorld.set(name, sourcePosed)
    targetWorld.set(name, targetPosed)
    const authored = pose[name]
    if (authored) {
      const converted: PoseBones[string] = {}
      if (authored.rotation) {
        const local = targetParent.invert().multiply(targetPosed).normalize()
        converted.rotation = local.toArray() as [number, number, number, number]
      }
      if (authored.position) {
        const delta = new Vector3()
          .fromArray(authored.position)
          .sub(new Vector3().fromArray(from.position))
        delta
          .applyQuaternion(new Quaternion().fromArray(from.parentRotation))
          .applyQuaternion(
            new Quaternion().fromArray(to.parentRotation).invert(),
          )
          .add(new Vector3().fromArray(to.position))
        converted.position = delta.toArray() as [number, number, number]
      }
      result[name] = converted
    }
    visiting.delete(name)
    return true
  }
  for (const name of Object.keys(pose)) if (!convert(name)) return null
  // Ancestors traversed solely for the conversion were not authored and must stay untouched.
  for (const name of Object.keys(result))
    if (!(name in pose)) delete result[name]
  return result
}
