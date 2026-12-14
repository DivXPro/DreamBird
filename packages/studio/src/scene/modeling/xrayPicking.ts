import {Frustum, Matrix4, Vector3} from 'three'
import type {Camera, Mesh, Object3D} from 'three'
import type {BoxSelectRect} from '../boxSelect'

// Clip each primitive against the selection frustum in local space. This
// preserves the visible picker's intersection rule, including crossing edges,
// while also accepting occluded and back-facing geometry.
export function xrayFeatureIds(
  mesh: Mesh,
  camera: Camera,
  canvas: HTMLCanvasElement,
  box: BoxSelectRect,
  xyz: Float32Array,
  stride: number,
) {
  for (let node: Object3D | null = mesh; node; node = node.parent)
    if (!node.visible) return []
  if (
    !mesh.layers.test(camera.layers) ||
    (Array.isArray(mesh.material)
      ? mesh.material.every((m) => !m.visible)
      : !mesh.material.visible)
  )
    return []

  const {width, height} = canvas.getBoundingClientRect()
  const left = Math.max(0, box.left),
    top = Math.max(0, box.top)
  const w = Math.min(width, box.left + box.width) - left
  const h = Math.min(height, box.top + box.height) - top
  if (w <= 0 || h <= 0) return []
  camera.updateWorldMatrix(true, false)
  mesh.updateWorldMatrix(true, false)
  const crop = new Matrix4()
    .makeScale(width / w, height / h, 1)
    .setPosition((width - 2 * left) / w - 1, 1 - (height - 2 * top) / h, 0)
    .multiply(camera.projectionMatrix)
    .multiply(camera.matrixWorldInverse)
    .multiply(mesh.matrixWorld)
  const frustum = new Frustum().setFromProjectionMatrix(crop)
  const primitive = Array.from({length: stride}, () => new Vector3())
  const result: number[] = []
  for (let i = 0; i < xyz.length; i += 3 * stride) {
    for (let j = 0; j < stride; j++) primitive[j].fromArray(xyz, i + 3 * j)
    if (intersects(frustum, primitive)) result.push(i / (3 * stride) + 1)
  }
  return result
}

function intersects(frustum: Frustum, points: Vector3[]) {
  if (points.length === 1) return frustum.containsPoint(points[0])
  for (const plane of frustum.planes) {
    let inside = 0
    for (const p of points) if (plane.distanceToPoint(p) >= 0) inside++
    if (!inside) return false
    if (inside === points.length) continue
    const clipped: Vector3[] = []
    let prev = points[points.length - 1]
    let d = plane.distanceToPoint(prev)
    for (const p of points) {
      const next = plane.distanceToPoint(p)
      if (d * next < 0) clipped.push(prev.clone().lerp(p, d / (d - next)))
      if (next >= 0) clipped.push(p)
      prev = p
      d = next
    }
    points = clipped
  }
  return true
}
