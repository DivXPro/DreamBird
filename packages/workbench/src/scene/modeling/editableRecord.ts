import {maxTriangles} from './limits'
import type {EditableRecord} from './editable'

// Reject broken references before a document reaches WASM. Geometric checks
// (planarity, intersections and winding) belong to the Rust evaluator.
export function validTopology(value: unknown): value is EditableRecord {
  const m = value as EditableRecord
  const known = (item: object, keys: string[]) =>
    Object.keys(item).every((k) => keys.includes(k))
  if (
    !m ||
    !known(m, [
      'version',
      'generation',
      'nextId',
      'vertices',
      'edges',
      'faces',
    ]) ||
    m.version !== 1 ||
    !Number.isSafeInteger(m.generation) ||
    m.generation < 0 ||
    !Number.isInteger(m.nextId) ||
    m.nextId < 1 ||
    m.nextId > 0xffffffff ||
    !Array.isArray(m.vertices) ||
    !Array.isArray(m.edges) ||
    !Array.isArray(m.faces) ||
    m.vertices.length > 3 * maxTriangles ||
    m.edges.length > 3 * maxTriangles ||
    m.faces.length > maxTriangles
  )
    return false
  const ids = new Set<number>(),
    vertices = new Set<number>(),
    pairs = new Set<string>()
  const take = (id: number) =>
    Number.isInteger(id) &&
    id > 0 &&
    id < m.nextId &&
    !ids.has(id) &&
    !!ids.add(id)
  const vector = (a: number[], n: number) =>
    Array.isArray(a) && a.length === n && a.every(Number.isFinite)
  for (const v of m.vertices) {
    if (
      !v ||
      !known(v, ['id', 'position', 'color', 'weights']) ||
      (v.color !== undefined && !vector(v.color, 4)) ||
      (v.weights !== undefined &&
        (!Array.isArray(v.weights) || !v.weights.every(Number.isFinite))) ||
      !take(v.id) ||
      !vector(v.position, 3) ||
      v.position.some((x) => Math.abs(x) > 1e5)
    )
      return false
    vertices.add(v.id)
  }
  const pair = (a: number, b: number) => (a < b ? a + ':' + b : b + ':' + a)
  for (const e of m.edges) {
    if (
      !e ||
      !known(e, ['id', 'vertices', 'sharp', 'seam', 'crease']) ||
      (e.sharp !== undefined && typeof e.sharp !== 'boolean') ||
      (e.seam !== undefined && typeof e.seam !== 'boolean') ||
      (e.crease !== undefined && !Number.isFinite(e.crease)) ||
      !take(e.id) ||
      !vector(e.vertices, 2)
    )
      return false
    const [a, b] = e.vertices
    if (
      a === b ||
      !vertices.has(a) ||
      !vertices.has(b) ||
      pairs.has(pair(a, b))
    )
      return false
    pairs.add(pair(a, b))
  }
  let triangles = 0
  for (const face of m.faces) {
    if (
      !face ||
      !known(face, [
        'id',
        'vertices',
        'material',
        'smooth',
        'tags',
        'source',
        'uv',
        'normals',
        'colors',
      ]) ||
      (face.material !== undefined &&
        (!Number.isInteger(face.material) ||
          face.material < 0 ||
          face.material > 0xffffffff)) ||
      (face.smooth !== undefined && typeof face.smooth !== 'boolean') ||
      (face.source !== undefined && typeof face.source !== 'string') ||
      (face.tags !== undefined &&
        (!Array.isArray(face.tags) ||
          !face.tags.every((t) => typeof t === 'string'))) ||
      !take(face.id) ||
      !Array.isArray(face.vertices)
    )
      return false
    const ring = face.vertices
    if (
      ring.length < 3 ||
      (triangles += ring.length - 2) > maxTriangles ||
      new Set(ring).size !== ring.length
    )
      return false
    if (
      !ring.every(
        (a, i) =>
          vertices.has(a) && pairs.has(pair(a, ring[(i + 1) % ring.length])),
      )
    )
      return false
    for (const [attr, width] of [
      [face.uv, 2],
      [face.normals, 3],
      [face.colors, 4],
    ] as const) {
      if (
        attr !== undefined &&
        (!Array.isArray(attr) ||
          attr.length !== ring.length ||
          !attr.every((c) => vector(c, width)))
      )
        return false
    }
  }
  return true
}
