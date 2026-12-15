import {Matrix4, Vector3} from 'three'
import type {Object3D} from 'three'

export function captureSelectionTranslation(nodes: Object3D[]) {
  const selected = new Set(nodes)
  const roots = nodes.filter((node) => {
    for (let parent = node.parent; parent; parent = parent.parent) {
      if (selected.has(parent)) return false
    }
    return true
  })
  const starts = roots.map((node) => {
    node.updateWorldMatrix(true, false)
    return {
      node,
      world: node.getWorldPosition(new Vector3()),
      parentInverse: node.parent
        ? new Matrix4().copy(node.parent.matrixWorld).invert()
        : new Matrix4(),
    }
  })
  return {
    positions(delta: Vector3) {
      return starts.map(({node, world, parentInverse}) => ({
        node,
        position: world.clone().add(delta).applyMatrix4(parentInverse),
      }))
    },
  }
}
