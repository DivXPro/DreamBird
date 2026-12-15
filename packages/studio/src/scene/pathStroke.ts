import {DynamicDrawUsage, LineSegments} from 'three'
import type {
  BufferAttribute,
  BufferGeometry,
  InterleavedBufferAttribute,
  Line,
  LineBasicMaterial,
  Object3D,
} from 'three'
import {LineMaterial, LineSegments2, LineSegmentsGeometry} from 'three-stdlib'

const strokes = new WeakMap<Object3D, LineSegments2>()

export function getPathStroke(source: Object3D) {
  return strokes.get(source)
}

export function createPathStroke(
  source: Line<BufferGeometry, LineBasicMaterial>,
  width: number,
) {
  const positions = source.geometry.getAttribute('position') as BufferAttribute
  const points = positions.array as Float32Array
  const paired = source instanceof LineSegments || positions.count === 2
  const segments = paired ? points : new Float32Array((positions.count - 1) * 6)
  const geometry = new LineSegmentsGeometry().setPositions(segments)
  geometry.instanceCount = 0
  const start = geometry.getAttribute(
    'instanceStart',
  ) as InterleavedBufferAttribute
  start.data.setUsage(DynamicDrawUsage)
  const material = new LineMaterial({
    linewidth: width,
    worldUnits: false,
    toneMapped: false,
    depthTest: source.material.depthTest,
    depthWrite: source.material.depthWrite,
    transparent: source.material.transparent,
    opacity: source.material.opacity,
  })
  material.color = source.material.color
  const stroke = new LineSegments2(geometry, material)
  stroke.frustumCulled = false
  stroke.renderOrder = source.renderOrder
  // 保留原折线的拾取范围，宽线只负责显示。
  stroke.raycast = () => {}

  function sync() {
    const count = Math.min(positions.count, source.geometry.drawRange.count)
    geometry.instanceCount = paired ? count / 2 : Math.max(0, count - 1)
    if (!paired) {
      for (let i = 0; i < geometry.instanceCount; i++) {
        const offset = i * 3
        for (let j = 0; j < 6; j++) segments[i * 6 + j] = points[offset + j]!
      }
    }
    start.needsUpdate = true
  }

  function attach() {
    source.material.visible = false
    source.add(stroke)
    strokes.set(source, stroke)
    return () => {
      strokes.delete(source)
      source.remove(stroke)
      source.material.visible = true
      geometry.dispose()
      material.dispose()
    }
  }

  return {material, sync, attach}
}
