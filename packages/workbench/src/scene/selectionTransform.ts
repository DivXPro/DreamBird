import {Euler, Matrix4, Quaternion, Vector3} from 'three'
import type {Object3D} from 'three'
import {
  transformPoint,
  type ModalDelta,
  type TransformMode,
} from './modalTransform'
import type {ViewportSettings} from './viewportSettings'
import {captureSelectionTranslation} from './selectionTranslation'

/** Compute the pivot without changing the selected nodes' parentage. */
export function selectionPivot(nodes: Object3D[], settings: ViewportSettings) {
  if (settings.pivot === 'cursor') return new Vector3(...settings.cursor)
  if (settings.pivot === 'active')
    return nodes[0]!.getWorldPosition(new Vector3())
  const center = new Vector3()
  const position = new Vector3()
  for (const node of nodes) center.add(node.getWorldPosition(position))
  return center.divideScalar(nodes.length)
}

/** Theatre stores TRS, so a world stretch that introduces shear can only
 * retain the lengths of the transformed local axes. Keep their existing signs
 * and apply a reflection to the axis most closely aligned to the stretch. */
function stretch(scale: Vector3, orientation: Quaternion, delta: ModalDelta) {
  const basis = delta.basis.clone().invert().multiply(orientation)
  const result = scale.clone()
  const axis = new Vector3()
  for (let i = 0; i < 3; i++) {
    axis.setScalar(0).setComponent(i, 1).applyQuaternion(basis)
    const dominant =
      Math.abs(axis.x) >= Math.abs(axis.y)
        ? Math.abs(axis.x) >= Math.abs(axis.z)
          ? 0
          : 2
        : Math.abs(axis.y) >= Math.abs(axis.z)
          ? 1
          : 2
    const factor = axis.multiply(delta.scale).length()
    result.setComponent(
      i,
      scale.getComponent(i) *
        factor *
        Math.sign(delta.scale.getComponent(dominant) || 1),
    )
  }
  return result
}

export function captureSelectionTransform(
  nodes: Object3D[],
  settings: ViewportSettings,
) {
  const translation = captureSelectionTranslation(nodes)
  const starts = translation.positions(new Vector3()).map(({node}) => ({
    node,
    world: node.getWorldPosition(new Vector3()),
    orientation: node.getWorldQuaternion(new Quaternion()),
    scale: node.scale.clone(),
    order: node.rotation.order,
    parentInverse: node.parent
      ? node.parent.matrixWorld.clone().invert()
      : new Matrix4(),
    parentRotation: node.parent
      ? node.parent.getWorldQuaternion(new Quaternion()).invert()
      : new Quaternion(),
  }))
  const pivot = selectionPivot(
    starts.map(({node}) => node),
    settings,
  )
  return {
    pivot,
    orbiting: starts
      .filter(
        ({world}) => settings.pivot !== 'individual' && !world.equals(pivot),
      )
      .map(({node}) => node),
    orientation: starts[0]!.orientation,
    apply(mode: TransformMode, delta: ModalDelta) {
      if (mode === 'translate') return translation.positions(delta.translation)
      return starts.map(
        ({
          node,
          world,
          scale,
          orientation,
          order,
          parentInverse,
          parentRotation,
        }) => {
          const position =
            settings.pivot === 'individual' || world.equals(pivot)
              ? undefined
              : transformPoint(world, pivot, delta).applyMatrix4(parentInverse)
          if (mode === 'rotate') {
            const local = parentRotation
              .clone()
              .multiply(delta.rotation)
              .multiply(orientation)
            return {
              node,
              position,
              rotation: new Euler().setFromQuaternion(local, order),
            }
          }
          return {node, position, scale: stretch(scale, orientation, delta)}
        },
      )
    },
  }
}
