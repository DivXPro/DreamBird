import {Euler, Matrix4, Quaternion, Vector3} from 'three'
import type {Group} from 'three'
import type {ActionEditorObjectValues} from './actionEditor/keys'
import type {RootTransformProps} from './animationStrips/actionSampling'
import type {
  CharacterPathEvaluation,
  CharacterPathValues,
} from './characterPaths'
import {applyCharacterFollowPath} from './followPath'

const zero = {x: 0, y: 0, z: 0}
const one = {x: 1, y: 1, z: 1}

export function createPlacementTransform() {
  const pathTransform = {position: new Vector3(), quaternion: new Quaternion()}
  const rotation = new Euler()
  const lastWorld = new Matrix4()
  let previous: Group | undefined

  return function updatePlacementTransform(
    group: Group,
    values: RootTransformProps & CharacterPathValues,
    object: ActionEditorObjectValues | undefined,
    path: CharacterPathEvaluation | undefined,
    influence: number,
    supportsOrientation: boolean,
    childrenChanged: boolean,
  ) {
    const active = path?.status === 'active' && influence > 0
    const missing =
      path?.status === 'missing' && path.clipId === undefined && influence > 0
    const ownsRotation = active
      ? path.orient
      : missing &&
        (values.characterPathModelOrient ??
          (supportsOrientation && (values.characterPathOrient ?? true)))
    const baseRotation = values.rotation ?? zero
    const scale = object?.scale ?? values.scale ?? one
    let position =
      (!active && !missing ? object?.position : undefined) ??
      values.position ??
      zero
    let quaternion = ownsRotation ? undefined : object?.quaternion

    if (active) {
      pathTransform.position.copy(position)
      if (path.orient) {
        rotation.set(
          baseRotation.x,
          baseRotation.y,
          baseRotation.z,
          group.rotation.order,
        )
        pathTransform.quaternion.setFromEuler(rotation)
        quaternion = pathTransform.quaternion
      }
      applyCharacterFollowPath(
        pathTransform,
        path,
        influence,
        values.characterPathTilt ?? false,
      )
      position = pathTransform.position
    }

    if (!group.position.equals(position)) group.position.copy(position)
    if (!group.scale.equals(scale)) group.scale.copy(scale)
    if (quaternion) {
      const current = group.quaternion
      if (
        current.x !== quaternion.x ||
        current.y !== quaternion.y ||
        current.z !== quaternion.z ||
        current.w !== quaternion.w
      )
        current.copy(quaternion)
    } else if (
      group.rotation.x !== baseRotation.x ||
      group.rotation.y !== baseRotation.y ||
      group.rotation.z !== baseRotation.z
    ) {
      group.rotation.set(baseRotation.x, baseRotation.y, baseRotation.z)
    }

    // 操作手柄可能已改写整棵子树，父级也可能在本帧移动。
    const refresh =
      childrenChanged ||
      previous !== group ||
      group.matrixWorldNeedsUpdate ||
      !lastWorld.equals(group.matrixWorld)
    group.updateWorldMatrix(true, false)
    if (!refresh && lastWorld.equals(group.matrixWorld)) return
    previous = group
    lastWorld.copy(group.matrixWorld)
    for (const child of group.children) child.updateMatrixWorld(true)
  }
}
