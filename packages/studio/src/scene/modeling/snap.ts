import {type Matrix4, Vector3, type Mesh, type Object3D} from 'three'
import {topologyOf} from './mesh'
import type {GroundPoint} from './ground'
import {isEditorOnly} from '../editorOnly'
type Segment = [GroundPoint, GroundPoint]
// Capture only real crease edges. Intersect crossing edges with the work
// plane, rather than snapping to a point at an unrelated depth.
export function snapTargets(frame: Matrix4, roots: ReadonlySet<Object3D>) {
  const inverse = frame.clone().invert()
  const segments: Segment[] = []
  const visited = new Set<Object3D>()
  for (const root of roots)
    root.traverseVisible((obj) => {
      const mesh = obj as Mesh
      if (!mesh.isMesh || visited.has(mesh) || isEditorOnly(mesh)) return
      visited.add(mesh)
      const edges = topologyOf(mesh.geometry)?.edgeEndpoints
      if (!edges) return
      mesh.updateWorldMatrix(true, false)
      const toLocal = inverse.clone().multiply(mesh.matrixWorld)
      const attr = mesh.geometry.getAttribute('position')
      const at = (j: number) =>
        new Vector3().fromBufferAttribute(attr, edges[j]).applyMatrix4(toLocal)
      for (let i = 0; i < edges.length; i += 2) {
        const a = at(i),
          b = at(i + 1)
        const onA = Math.abs(a.y) < 1e-5,
          onB = Math.abs(b.y) < 1e-5
        if (onA && onB) segments.push([a, b])
        else if (onA || onB || a.y * b.y < 0) {
          const p = onA ? a : onB ? b : a.lerp(b, a.y / (a.y - b.y))
          segments.push([p, p])
        }
      }
    })
  return segments
}
export function snapGeometry(
  segments: Segment[],
  hit: GroundPoint,
  project: (p: GroundPoint) => {x: number; y: number; visible?: boolean},
) {
  const cursor = project(hit)
  let best = Infinity,
    result: GroundPoint | undefined
  function candidate({x, z}: GroundPoint, edge = false) {
    const p = project({x, z})
    const d = Math.hypot(p.x - cursor.x, p.y - cursor.y)
    if (p.visible === false || d > (edge ? 6 : 10) || !Number.isFinite(d))
      return
    const score = d + (edge ? 11 : 0)
    if (score < best) {
      best = score
      result = {x, z}
    }
  }
  // Only pair segments under the pointer, bounding the cost on dense models.
  const nearby: Segment[] = []
  for (const [a, b] of segments) {
    candidate(a)
    if (a === b) continue
    candidate(b)
    const dx = b.x - a.x,
      dz = b.z - a.z
    candidate({x: a.x + dx / 2, z: a.z + dz / 2})
    const t = ((hit.x - a.x) * dx + (hit.z - a.z) * dz) / (dx * dx + dz * dz)
    if (!(t > 0 && t < 1)) continue
    const closest = {x: a.x + dx * t, z: a.z + dz * t}
    candidate(closest, true)
    const pixel = project(closest)
    if (
      nearby.length >= 32 ||
      Math.hypot(pixel.x - cursor.x, pixel.y - cursor.y) > 10
    )
      continue
    for (const [c, d] of nearby) {
      const u = d.x - c.x,
        v = d.z - c.z,
        det = dx * v - dz * u
      if (Math.abs(det) < 1e-12) continue
      const f = ((c.x - a.x) * v - (c.z - a.z) * u) / det
      const g = ((c.x - a.x) * dz - (c.z - a.z) * dx) / det
      if (f > 0 && f < 1 && g > 0 && g < 1)
        candidate({x: a.x + dx * f, z: a.z + dz * f})
    }
    nearby.push([a, b])
  }
  return result
}
