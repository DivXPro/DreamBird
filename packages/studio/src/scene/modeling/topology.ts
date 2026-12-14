import {Matrix4, Vector3, type Mesh, type Scene} from 'three'
import {topologyOf} from './mesh'

// Scope tool bodies to the mounted scene. Persist a frozen triangle stream,
// never a pointer to an object that might be animated or deleted later.
type Body = {mesh: Mesh; key: string; ready: () => boolean}
const scenes = new WeakMap<Scene, Map<Mesh, Body>>()
export function registerBody(scene: Scene, body: Body) {
  let bodies = scenes.get(scene)
  if (!bodies) scenes.set(scene, (bodies = new Map()))
  const set = bodies
  set.set(body.mesh, body)
  return () => {
    set.delete(body.mesh)
  }
}
export function operands(scene: Scene, mesh: Mesh) {
  return Array.from(scenes.get(scene)?.values() ?? []).filter(
    (b) => b.mesh !== mesh && b.ready(),
  )
}
export function snapshot(target: Mesh, tool: Mesh) {
  if (target === tool || !tool.geometry.index || !topologyOf(tool.geometry))
    return
  target.updateWorldMatrix(true, false)
  tool.updateWorldMatrix(true, false)
  const matrix = new Matrix4()
    .copy(target.matrixWorld)
    .invert()
    .multiply(tool.matrixWorld)
  const det = matrix.determinant()
  if (!Number.isFinite(det) || !det) return
  const index = tool.geometry.index
  const position = tool.geometry.getAttribute('position')
  if (index.count > 16384 * 3) return
  const triangles: number[] = []
  const p = new Vector3()
  for (let i = 0; i < index.count; i += 3) {
    for (const j of det < 0 ? [0, 2, 1] : [0, 1, 2]) {
      p.fromBufferAttribute(position, index.getX(i + j)).applyMatrix4(matrix)
      triangles.push(Math.fround(p.x), Math.fround(p.y), Math.fround(p.z))
    }
  }
  return triangles
}
export type Mode = 'vertex' | 'edge' | 'face'
// Resolve welded anchors from the selected planar region, not from its
// triangulation diagonals. A split normal or UV seam is still one vertex.
export function anchorsAt(mesh: Mesh, role: number, hit: Vector3, mode: Mode) {
  const g = mesh.geometry,
    topology = topologyOf(g)
  if (!topology || !g.index) return
  const attr = g.getAttribute('position')
  const vertex = (i: number) => new Vector3().fromBufferAttribute(attr, i)
  const points = new Map<string, Vector3>()
  topology.triangleToFace.forEach((id, i) => {
    if (id !== role) return
    for (let j = 0; j < 3; j++) {
      const p = vertex(g.index!.getX(i * 3 + j))
      points.set(p.toArray().join(), p)
    }
  })
  if (mode === 'face')
    return Array.from(points.values()).flatMap((p) => p.toArray())
  let closest = Infinity,
    anchors: number[] | undefined
  const edges = topology.edgeEndpoints
  const check = (distance: number, a: Vector3, b?: Vector3) => {
    if (distance >= closest) return
    closest = distance
    anchors = b ? [...a.toArray(), ...b.toArray()] : a.toArray()
  }
  for (let i = 0; i < edges.length; i += 2) {
    const a = vertex(edges[i]),
      b = vertex(edges[i + 1])
    if (!points.has(a.toArray().join()) || !points.has(b.toArray().join()))
      continue
    if (mode === 'vertex') {
      check(a.distanceToSquared(hit), a)
      check(b.distanceToSquared(hit), b)
    } else {
      const dir = b.clone().sub(a)
      const t = hit.clone().sub(a).dot(dir) / dir.lengthSq()
      check(
        a
          .clone()
          .addScaledVector(dir, Math.max(0, Math.min(1, t)))
          .distanceToSquared(hit),
        a,
        b,
      )
    }
  }
  return anchors
}
