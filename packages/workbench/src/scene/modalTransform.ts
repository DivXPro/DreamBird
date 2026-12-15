import {MathUtils, Quaternion, Vector3} from 'three'

export type TransformMode = 'translate' | 'rotate' | 'scale'
export type ModalDelta = {
  translation: Vector3
  rotation: Quaternion
  scale: Vector3
  /** The world orientation of the frame in which scale is expressed. */
  basis: Quaternion
}

export function identityDelta(basis = new Quaternion()): ModalDelta {
  return {
    translation: new Vector3(),
    rotation: new Quaternion(),
    scale: new Vector3(1, 1, 1),
    basis,
  }
}

export function transformPoint(
  point: Vector3,
  pivot: Vector3,
  delta: ModalDelta,
) {
  return point
    .clone()
    .sub(pivot)
    .applyQuaternion(delta.basis.clone().invert())
    .multiply(delta.scale)
    .applyQuaternion(delta.basis)
    .applyQuaternion(delta.rotation)
    .add(pivot)
    .add(delta.translation)
}

type Constraint = {axis: number; plane: boolean; local: boolean}
export function constrain(
  previous: Constraint | undefined,
  axis: number,
  plane: boolean,
  local: boolean,
): Constraint | undefined {
  if (previous?.axis !== axis || previous.plane !== plane)
    return {axis, plane, local}
  if (previous.local === local) return {axis, plane, local: !local}
  return undefined
}

export function roundStep(value: number, step: number) {
  return step > 0 ? Math.round(value / step) * step : value
}

const format = (x: number) => String(Number(x.toFixed(3)))

/** Every preview is evaluated from the original snapshot, never accumulated. */
export function resolveTransform(input: {
  mode: TransformMode
  basis: Quaternion
  view: Vector3
  up?: Vector3
  constraint?: Constraint
  translation: Vector3
  angle: number
  scale: number
  digits: string
  fine: boolean
  snap: boolean
  step: number
  target?: Vector3
}) {
  const {mode, basis, view, constraint, digits, snap, target} = input
  const delta = identityDelta(basis)
  const index = constraint?.axis
  const plane = constraint?.plane
  const direction = new Vector3()
  if (index !== undefined) direction.setComponent(index, 1)
  const axes = ['X', 'Y', 'Z']
  const axis = constraint
    ? (plane
        ? axes.filter((_, i) => i !== index).join('')
        : axes[constraint.axis]) + (constraint.local ? '′' : '')
    : undefined
  const sensitivity = input.fine ? 0.1 : 1
  const scalar = (raw: number, increment: number, origin = 0) => {
    if (digits) return Number(digits)
    const change = (raw - origin) * sensitivity
    return origin + (snap ? roundStep(change, increment * sensitivity) : change)
  }
  let value: string
  let moved: boolean
  if (mode === 'translate') {
    const inverse = basis.clone().invert()
    const v = delta.translation
      .copy(target ?? input.translation)
      .applyQuaternion(inverse)
    if (constraint) {
      // Solve the screen projection in the constrained frame so an oblique
      // axis follows the pointer. Geometry snapping already has real depth.
      const sight = view.clone().applyQuaternion(inverse)
      const depth = sight.dot(direction)
      if (plane) {
        if (!target && Math.abs(depth) > 0.1)
          v.addScaledVector(sight, -v.dot(direction) / depth)
        v.setComponent(constraint.axis, 0)
      } else if (target || digits) {
        v.projectOnVector(direction)
      } else {
        const projected = 1 - depth * depth
        const amount =
          projected > 0.01
            ? v.dot(direction) / projected
            : input.translation.dot(input.up ?? new Vector3(0, 1, 0))
        v.copy(direction).multiplyScalar(amount)
      }
    }
    if (digits) {
      if (constraint && !plane) v.copy(direction)
      else if (v.lengthSq() < 1e-18) v.setComponent(index === 0 ? 1 : 0, 1)
      v.setLength(Number(digits))
    } else if (!target) {
      v.multiplyScalar(sensitivity)
      if (snap && input.step > 0) {
        const step = input.step * sensitivity
        v.divideScalar(step).round().multiplyScalar(step)
      }
    }
    moved = v.lengthSq() > 1e-18
    value =
      digits ||
      (constraint && !plane
        ? format(v.getComponent(constraint.axis))
        : v.toArray().map(format).join(', '))
    v.applyQuaternion(basis)
  } else if (mode === 'rotate') {
    // A plane constrains the rotation to its normal.
    const normal = constraint ? direction.applyQuaternion(basis) : view
    const degrees = scalar(
      MathUtils.radToDeg(input.angle) * (normal.dot(view) < 0 ? -1 : 1),
      5,
    )
    delta.rotation.setFromAxisAngle(normal, MathUtils.degToRad(degrees))
    moved = Math.abs(degrees % 360) > 1e-9
    value = (digits || format(degrees)) + '°'
  } else {
    const factor = scalar(input.scale, 0.1, 1)
    if (!constraint || plane) delta.scale.setScalar(factor)
    if (constraint)
      delta.scale.setComponent(constraint.axis, plane ? 1 : factor)
    moved = Math.abs(factor - 1) > 1e-9
    value = (digits || format(factor)) + '×'
  }
  return {delta, axis, value, moved}
}
