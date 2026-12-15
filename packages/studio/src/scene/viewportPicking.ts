import {Matrix4, Vector3, Vector4} from 'three'
import type {Intersection, Line, Object3D} from 'three'

export const FRUSTUM_GROUP = 'shot-camera-frustum'

type LineHit = Intersection & {pixelDistance?: number}

export function visibleInViewport(node: Object3D) {
  for (let p: Object3D | null = node; p; p = p.parent) {
    if (!p.visible) return false
  }
  return true
}

function isFrustum(node: Object3D) {
  for (let p: Object3D | null = node; p; p = p.parent) {
    if (p.name === FRUSTUM_GROUP) return true
  }
  return false
}

// R3F has already sorted by layer and depth. Keep occlusion by solids, but
// let a model or path win over the shot camera's editor-only wireframe.
export function viewportHits<T extends LineHit>(hits: T[]): T[] {
  const objects: T[] = []
  const cameras: T[] = []
  for (const hit of hits) {
    if (!visibleInViewport(hit.object)) continue
    if (isFrustum(hit.object)) cameras.push(hit)
    else objects.push(hit)
  }
  // For neighboring paths prefer the nearest stroke up to the first surface.
  let best = 0
  for (let i = 0; i < objects.length; i++) {
    const distance = objects[i].pixelDistance
    if (distance === undefined) break
    if (distance < objects[best].pixelDistance!) best = i
  }
  if (best) objects.unshift(...objects.splice(best, 1))
  return objects.concat(cameras)
}

// Both path and frustum buffers are non-indexed. Project only drawn segments,
// clipping at the near plane before dividing by w, even for non-uniform scales.
export function screenLineRaycast(
  canvas: Pick<HTMLCanvasElement, 'clientWidth' | 'clientHeight'>,
  radius: number,
  segments = false,
): Line['raycast'] {
  const matrix = new Matrix4()
  const cursor = new Vector3()
  const a = new Vector4()
  const b = new Vector4()
  return function (this: Line, raycaster, hits) {
    const {camera, ray} = raycaster
    if (!camera || !this.visible) return
    const width = canvas.clientWidth
    const height = canvas.clientHeight
    if (!width || !height) return
    const position = this.geometry.getAttribute('position')
    const {start, count} = this.geometry.drawRange
    const end = Math.min(position.count, start + count)
    matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    ray.at(1, cursor).applyMatrix4(matrix)
    matrix.multiply(this.matrixWorld)
    let best: LineHit | undefined
    let limit = radius * radius
    for (let i = start; i + 1 < end; i += segments ? 2 : 1) {
      a.set(
        position.getX(i),
        position.getY(i),
        position.getZ(i),
        1,
      ).applyMatrix4(matrix)
      b.set(
        position.getX(i + 1),
        position.getY(i + 1),
        position.getZ(i + 1),
        1,
      ).applyMatrix4(matrix)
      const za = a.z + a.w
      const zb = b.z + b.w
      if (za < 0 && zb < 0) continue
      if (za < 0) a.lerp(b, za / (za - zb))
      if (zb < 0) b.lerp(a, zb / (zb - za))
      a.multiplyScalar(1 / a.w)
      b.multiplyScalar(1 / b.w)
      const x = ((a.x - cursor.x) * width) / 2
      const y = ((a.y - cursor.y) * height) / 2
      const dx = ((b.x - a.x) * width) / 2
      const dy = ((b.y - a.y) * height) / 2
      const lengthSq = dx * dx + dy * dy
      const t = lengthSq
        ? Math.max(0, Math.min(1, -(x * dx + y * dy) / lengthSq))
        : 0
      const d2 = (x + t * dx) ** 2 + (y + t * dy) ** 2
      if (d2 > limit) continue
      const z = a.z + t * (b.z - a.z)
      if (z > 1) continue
      const point = new Vector3(
        a.x + t * (b.x - a.x),
        a.y + t * (b.y - a.y),
        z,
      ).unproject(camera)
      const distance = ray.origin.distanceTo(point)
      if (distance < raycaster.near || distance > raycaster.far) continue
      if (d2 === limit && best && best.distance <= distance) continue
      limit = d2
      best = {
        object: this,
        distance,
        point,
        index: i,
        pixelDistance: Math.sqrt(d2),
      }
    }
    if (best) hits.push(best)
  }
}
