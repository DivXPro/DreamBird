import {
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Vector2,
  Vector3,
  Vector4,
} from 'three'
import type {Camera, Color, Object3D} from 'three'

export const MAX_PATH_ARROWS = 64
const LENGTH_PX = 6
const HALF_WIDTH_PX = 4
const MIN_SPACING_PX = 38
const POINT_CLEARANCE_PX = 16

export function createPathArrows(color: Color) {
  const positions = new BufferAttribute(
    new Float32Array(MAX_PATH_ARROWS * 12),
    3,
  )
  positions.setUsage(DynamicDrawUsage)
  const geometry = new BufferGeometry().setAttribute('position', positions)
  geometry.setDrawRange(0, 0)
  const line = new LineSegments(
    geometry,
    new LineBasicMaterial({
      color,
      toneMapped: false,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    }),
  )
  line.frustumCulled = false

  const toScreen = new Matrix4()
  const toLocal = new Matrix4()
  const tip = new Vector3()
  const tangent = new Vector4()
  const vertex = new Vector3()
  const occupied: Vector2[] = []
  let count = 0

  function write(x: number, y: number) {
    vertex.set(x, y, tip.z).applyMatrix4(toLocal)
    positions.setXYZ(count++, vertex.x, vertex.y, vertex.z)
  }

  function update(
    anchors: readonly Matrix4[],
    points: Iterable<Object3D>,
    camera: Camera,
    width: number,
    height: number,
  ) {
    if (!line.parent || width <= 0 || height <= 0) return
    toScreen
      .makeScale(width / 2, height / 2, 1)
      .multiply(camera.projectionMatrix)
      .multiply(camera.matrixWorldInverse)
      .multiply(line.parent.matrixWorld)
    toLocal.copy(toScreen).invert()
    let used = 0
    for (const point of points) {
      vertex.copy(point.position).applyMatrix4(toScreen)
      if (Math.abs(vertex.z) > 1) continue
      const slot = (occupied[used++] ??= new Vector2())
      slot.set(vertex.x, vertex.y)
    }
    const pointCount = used
    count = 0
    for (const anchor of anchors) {
      tip.setFromMatrixPosition(anchor).applyMatrix4(toScreen)
      if (
        Math.abs(tip.z) > 1 ||
        Math.abs(tip.x) > width / 2 ||
        Math.abs(tip.y) > height / 2
      )
        continue
      let blocked = false
      for (let i = 0; i < used; i++) {
        const min = i < pointCount ? POINT_CLEARANCE_PX : MIN_SPACING_PX
        const p = occupied[i]!
        if ((tip.x - p.x) ** 2 + (tip.y - p.y) ** 2 < min * min) {
          blocked = true
          break
        }
      }
      if (blocked) continue

      // 透视除法的导数保留了朝向相机的切线在屏幕上的实际方向。
      const m = anchor.elements
      tangent.set(m[4], m[5], m[6], 0).applyMatrix4(toScreen)
      const dx = tangent.x - tip.x * tangent.w
      const dy = tangent.y - tip.y * tangent.w
      const length = Math.hypot(dx, dy)
      if (length < 1e-6) continue
      const x = dx / length
      const y = dy / length
      const baseX = tip.x - x * LENGTH_PX
      const baseY = tip.y - y * LENGTH_PX
      write(baseX - y * HALF_WIDTH_PX, baseY + x * HALF_WIDTH_PX)
      write(tip.x, tip.y)
      write(tip.x, tip.y)
      write(baseX + y * HALF_WIDTH_PX, baseY - x * HALF_WIDTH_PX)
      const slot = (occupied[used++] ??= new Vector2())
      slot.set(tip.x, tip.y)
      if (count === positions.count) break
    }
    geometry.setDrawRange(0, count)
    positions.needsUpdate = true
  }

  return {line, update}
}
