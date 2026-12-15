import type {
  BoneControlHandle,
  ChainControlHandle,
  LimbControlHandle,
  LookAtControlHandle,
  RootControlHandle,
  RotateRings,
  SkeletonControls,
} from '@dreamerbird/threeik/controls'
import {Quaternion, Vector3} from 'three'

type Handle =
  | BoneControlHandle
  | ChainControlHandle
  | LimbControlHandle
  | LookAtControlHandle
  | RootControlHandle

/** Adapt threeIK's various handles to absolute world-space modal previews. */
export function legacyModalTarget(
  ctl: SkeletonControls,
  selected: string,
  mode: 'translate' | 'rotate',
) {
  const [name, sub] = selected.split(':')
  const handle = ctl.get<Handle>(name)
  if (!handle) return
  if (mode === 'translate') {
    const target =
      sub === 'elbow' && handle.kind === 'limb'
        ? handle.pole
        : sub
          ? undefined
          : handle.target
    if (!target || target.isDragging) return
    // The pole's draggable is its ball, not the orbit's origin.
    const object = target.dragObject
    return {
      startPos: object.getWorldPosition(new Vector3()),
      orientation: object.getWorldQuaternion(new Quaternion()),
      apply(position: Vector3) {
        if (!target.isDragging) target.beginExternalDrag()
        object.position.copy(position)
        object.parent?.worldToLocal(object.position)
        target.reclamp()
        return true
      },
      end: () => target.endExternalDrag(),
    }
  }
  const rings =
    sub === 'root' && handle.kind === 'limb'
      ? handle.shoulderRings
      : sub === 'elbow' && handle.kind === 'limb'
        ? handle.elbowRings
        : !sub && 'rings' in handle
          ? handle.rings
          : undefined
  if (!rings || rings.isDragging) return
  const orientation = rings.getWorldQuaternion(new Quaternion())
  return {
    startPos: rings.getWorldPosition(new Vector3()),
    orientation,
    apply(_position: Vector3, rotation: Quaternion) {
      // A nonnegative axis triggers threeIK's initial snapshot, including the
      // head's parent-share gate. The modal can change axes mid-gesture.
      if (!rings.isDragging) rings.beginExternalDrag(0)
      if (rings.onDragDelta)
        return applyLimbRotation(rings, orientation, rotation)
      rings.quaternion.multiplyQuaternions(rotation, orientation)
      if (rings.parent)
        rings.quaternion.premultiply(
          rings.parent.getWorldQuaternion(new Quaternion()).invert(),
        )
      rings.updateExternalDrag()
      return true
    },
    end: () => rings.endExternalDrag(),
  }
}

function applyLimbRotation(
  rings: RotateRings,
  orientation: Quaternion,
  rotation: Quaternion,
) {
  // Shoulder/hip callbacks rotate the whole limb around the supplied world
  // axis. The fixed-axis twist extraction in updateExternalDrag would lose
  // the view axis or any axis selected after the initial key press.
  if (rings.axisMask[2]) {
    const axis = new Vector3(rotation.x, rotation.y, rotation.z)
    const angle = 2 * Math.atan2(axis.length(), rotation.w)
    rings.onDragDelta!(0, angle, axis.normalize())
    return true
  }
  // Elbow/knee rings only admit local Y bend and X roll. Re-evaluate both
  // from the press snapshot so switching axes also clears the old channel.
  const local = orientation
    .clone()
    .invert()
    .multiply(rotation)
    .multiply(orientation)
  // Project onto the two supported twist axes, retaining large single-axis
  // angles without an Euler decomposition's 90-degree branch switch.
  const twist = (component: number) =>
    Math.abs(component) < 1e-12 ? 0 : 2 * Math.atan2(component, local.w)
  const x = twist(local.x)
  const y = twist(local.y)
  rings.onDragDelta!(0, x, new Vector3(1, 0, 0).applyQuaternion(orientation))
  rings.onDragDelta!(1, y, new Vector3(0, 1, 0).applyQuaternion(orientation))
  return Math.abs(x) + Math.abs(y) > 1e-9
}
