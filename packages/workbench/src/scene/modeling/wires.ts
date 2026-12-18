import {maxTriangles} from './limits'
import type {Packet} from './kernel'

export type Wires = {vertices: number[][]; edges: number[][]}
type WireMode = 'vertex' | 'edge'

// Edit anchors use float32 position identity, including after a document reload.
export function isWires(
  value: unknown,
  surface?: Float32Array,
): value is Wires {
  if (!value || typeof value !== 'object') return false
  const {vertices, edges} = value as Wires
  if (
    !Array.isArray(vertices) ||
    !vertices.length ||
    vertices.length > 3 * maxTriangles ||
    !Array.isArray(edges) ||
    edges.length > 3 * maxTriangles
  )
    return false
  const points = new Set<string>()
  for (const v of vertices) {
    if (!Array.isArray(v) || v.length !== 3) return false
    for (const n of v)
      if (!Number.isFinite(n) || Math.abs(n) > 1e5) return false
    const key = v.map(Math.fround).join()
    if (points.has(key)) return false
    points.add(key)
  }
  if (surface) {
    // A loose anchor coincident with a surface corner could resolve to the
    // wrong edit target. Avoid making a string for every vertex of a big mesh.
    const xs = new Set(vertices.map(([x]) => Math.fround(x)))
    for (let i = 0; i < surface.length; i += 3)
      if (xs.has(surface[i]) && points.has(surface.subarray(i, i + 3).join()))
        return false
  }
  const pairs = new Set<number>()
  for (const edge of edges) {
    if (!Array.isArray(edge) || edge.length !== 2) return false
    for (const i of edge)
      if (!Number.isInteger(i) || i < 0 || i >= vertices.length) return false
    const [a, b] = edge
    const key = Math.min(a, b) * vertices.length + Math.max(a, b)
    if (a === b || pairs.has(key)) return false
    pairs.add(key)
  }
  return true
}

export function duplicateWires(
  wires: Wires | undefined,
  mode: WireMode,
  parts: number[][],
  delta: number[],
): Wires {
  const vertices = wires?.vertices.slice() ?? []
  const edges = wires?.edges.slice() ?? []
  const copies = new Map<string, number>()
  const copy = (point: number[]) => {
    const key = point.join()
    const existing = copies.get(key)
    if (existing !== undefined) return existing
    const index = vertices.length
    vertices.push(point.map((v, i) => Math.fround(v + delta[i])))
    copies.set(key, index)
    return index
  }
  for (const part of parts) {
    const a = copy(part.slice(0, 3))
    if (mode === 'edge') edges.push([a, copy(part.slice(3))])
  }
  return {vertices, edges}
}

// Append the cage without introducing triangles, fake edges, or changes to
// surface IDs. All attributes still travel in one transferable buffer.
export function appendWires(surface: Packet, wires: Wires): Packet {
  const {vertices, edges} = wires
  const base = surface.positions.length / 3
  const count = base + vertices.length
  const loose = new Set(vertices.keys())
  for (const [a, b] of edges) {
    loose.delete(a)
    loose.delete(b)
  }
  const data = new ArrayBuffer(
    surface.positions.buffer.byteLength +
      4 *
        ((surface.colors ? 11 : 8) * vertices.length +
          2 * edges.length +
          loose.size),
  )
  let offset = 0
  const floats = (source: Float32Array, stride: number) => {
    const array = new Float32Array(data, offset, stride * count)
    array.set(source)
    offset += array.byteLength
    return array
  }
  const ints = (source: Uint32Array, more = 0) => {
    const array = new Uint32Array(data, offset, source.length + more)
    array.set(source)
    offset += array.byteLength
    return array
  }
  const positions = floats(surface.positions, 3)
  const normals = floats(surface.normals, 3)
  const uv = floats(surface.uv, 2)
  const indices = ints(surface.indices)
  const triangleToFace = ints(surface.triangleToFace)
  const edgeEndpoints = ints(surface.edgeEndpoints, edges.length * 2)
  const colors = surface.colors && floats(surface.colors, 3)
  colors?.fill(1, 3 * base)
  vertices.forEach((v, i) => {
    positions.set(v, 3 * (base + i))
    normals[3 * (base + i) + 1] = 1
  })
  edges.forEach(([a, b], i) => {
    const at = surface.edgeEndpoints.length + i * 2
    edgeEndpoints[at] = base + a
    edgeEndpoints[at + 1] = base + b
  })
  const isolated = new Uint32Array(data, offset, loose.size)
  let i = 0
  for (const index of loose) isolated[i++] = base + index
  return {
    ...surface,
    positions,
    normals,
    uv,
    indices,
    triangleToFace,
    edgeEndpoints,
    ...(colors ? {colors} : {}),
    wires: {vertices: vertices.length, edges: edges.length, isolated},
  }
}

// Vertex picking uses one ID per edge endpoint followed by isolated points.
// The first occurrence identifies a shared corner across capture/resume.
export function wireIds(packet: Packet, mode: WireMode, indices: number[]) {
  const {wires, edgeEndpoints} = packet
  if (!wires) return []
  const start = edgeEndpoints.length - 2 * wires.edges
  if (mode === 'edge') return indices.map((i) => start / 2 + i + 1)
  const base = packet.positions.length / 3 - wires.vertices
  const ids = new Uint32Array(wires.vertices)
  for (let i = start; i < edgeEndpoints.length; i++)
    ids[edgeEndpoints[i] - base] ||= i + 1
  wires.isolated.forEach(
    (v, i) => (ids[v - base] = edgeEndpoints.length + i + 1),
  )
  return indices.map((i) => ids[i])
}

export function wireIndices(packet: Packet, mode: WireMode, ids: number[]) {
  const {wires, edgeEndpoints} = packet
  if (!wires) return ids.map(() => -1)
  const start = edgeEndpoints.length - 2 * wires.edges
  const base = packet.positions.length / 3 - wires.vertices
  return ids.map((id) => {
    const i = id - 1
    if (mode === 'edge') return i < start / 2 ? -1 : i - start / 2
    if (i < start) return -1
    return (edgeEndpoints[i] ?? wires.isolated[i - edgeEndpoints.length]) - base
  })
}
