import {Matrix4, Vector3, Vector4} from 'three'
import type {Camera, Object3D} from 'three'

export const PATH_MARKER_SIZE_PX = 8

export function createPathMarkerSizer() {
  const localToClip = new Matrix4()
  const viewToLocal = new Matrix4()
  const clip = new Vector4()
  const scale = new Vector3()
  let pixelScale = 0

  function size(node: Object3D | null, diameter: number) {
    if (!node?.visible) return
    const {x, y, z} = node.position
    clip.set(x, y, z, 1).applyMatrix4(localToClip)
    // 非等比缩放下，朝向相机的圆片在路径局部空间中可能需要剪切变换。
    node.matrixAutoUpdate = false
    node.matrix
      .copy(viewToLocal)
      .scale(scale.setScalar(Math.abs(clip.w) * pixelScale * diameter))
      .setPosition(node.position)
    node.matrixWorldNeedsUpdate = true
  }

  return (parent: Object3D, camera: Camera, height: number) => {
    camera.updateWorldMatrix(true, false)
    parent.updateWorldMatrix(true, false)
    viewToLocal.multiplyMatrices(camera.matrixWorldInverse, parent.matrixWorld)
    localToClip.multiplyMatrices(camera.projectionMatrix, viewToLocal)
    viewToLocal.invert()
    pixelScale = 2 / (Math.max(1, height) * camera.projectionMatrix.elements[5])
    return size
  }
}
