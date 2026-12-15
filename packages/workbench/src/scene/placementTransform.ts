import {Euler, Matrix4, Quaternion, Vector3} from 'three'
import type {Group} from 'three'
import type {ActionEditorObjectValues} from './actionEditor/keys'
import type {RootTransformProps} from './animationStrips/actionSampling'
import type {
  CharacterPathEvaluation,
  CharacterPathValues,
} from './characterPaths'
import {applyCharacterFollowPath} from './followPath'

import type {RootMotionFrame} from './rootMotion/evaluate'
const up = new Vector3(0, 1, 0)
const zero = {x: 0, y: 0, z: 0}
const one = {x: 1, y: 1, z: 1}

// Shared by evaluation and inspection. Resolve authored overrides before
// blending in a path, retaining independent control of each translation axis.
export function placementAuthority(
  path: CharacterPathEvaluation | undefined,
  influence: number,
  object: ActionEditorObjectValues | undefined,
  keyed: {x: boolean; y: boolean; z: boolean; yaw: boolean} | undefined,
  hasMotion: boolean,
) {
  const active = path?.status === 'active' && influence > 0
  const missing =
    path?.status === 'missing' && path.clipId === undefined && influence > 0
  const pathYaw = active && path.orient
  const objectPosition =
    Boolean(object?.position) && (hasMotion || (!active && !missing))
  const objectYaw = Boolean(object?.quaternion) && (hasMotion || !pathYaw)
  const controlled = (axis: 'x' | 'y' | 'z') =>
    objectPosition || Boolean(keyed?.[axis])
  return {
    active,
    missing,
    pathYaw,
    objectPosition,
    objectYaw,
    x: controlled('x'),
    y: controlled('y'),
    z: controlled('z'),
    yaw: objectYaw || Boolean(keyed?.yaw),
  }
}

export function createPlacementTransform() {
  const pathTransform = {position: new Vector3(), quaternion: new Quaternion()}
  const rotation = new Euler()
  const heading = new Quaternion(),
    turn = new Quaternion(),
    offset = new Vector3()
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
    motion?: RootMotionFrame,
    modelScale = 1,
    keyed?: {x: boolean; y: boolean; z: boolean; yaw: boolean},
  ) {
    const authority = placementAuthority(
      path,
      influence,
      object,
      keyed,
      !!motion,
    )
    const {active, missing} = authority
    const ownsRotation = active
      ? authority.pathYaw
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

    if (motion) {
      const {anchor, displacement: d} = motion
      const authored =
        object?.quaternion ?? (keyed?.yaw ? undefined : anchor?.quaternion)
      if (authored) heading.copy(authored)
      else
        heading.setFromEuler(
          rotation.set(
            baseRotation.x,
            baseRotation.y,
            baseRotation.z,
            group.rotation.order,
          ),
        )
      const origin =
        object?.position ?? anchor?.position ?? values.position ?? zero
      offset
        .set(d.x, d.y, d.z)
        .multiply(scale)
        .multiplyScalar(modelScale)
        .applyQuaternion(heading)
      if (authority.x) offset.x = 0
      if (authority.y) offset.y = 0
      if (authority.z) offset.z = 0
      position = offset.add(origin)
      if (!object?.position && anchor?.position && values.position) {
        if (keyed?.x) offset.x = values.position.x
        if (keyed?.y) offset.y = values.position.y
        if (keyed?.z) offset.z = values.position.z
      }
      if (!authority.yaw && d.yaw)
        heading.multiply(turn.setFromAxisAngle(up, d.yaw))
      quaternion = heading
    }
    if (active && path?.status === 'active') {
      pathTransform.position.copy(position)
      if (path.orient) {
        rotation.set(
          baseRotation.x,
          baseRotation.y,
          baseRotation.z,
          group.rotation.order,
        )
        if (motion) pathTransform.quaternion.copy(heading)
        else pathTransform.quaternion.setFromEuler(rotation)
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
