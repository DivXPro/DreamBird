import type {EditableResult} from './editable'
import {packEditableResult} from './editableBuffers'
import type {IndexedMesh} from './document'
import type {Packet} from './kernel'
import {Vector3} from 'three'

// One corner per face vertex keeps UV and normal seams independent of
// identity. Loose endpoints reuse surface corners for mixed wire/surface edits.
export function projectTopology(result: EditableResult): Packet {
  const editable = packEditableResult(result)
  const {mesh, triangles} = editable
  const vertices = new Map<number, number>()
  mesh.vertexIds.forEach((id, index) => vertices.set(id, index))
  const representative = new Int32Array(mesh.vertexIds.length).fill(-1)
  const faceStart = new Map<number, number>()
  const surfaceCount = mesh.faceVertices.length
  const surfaceVertices = new Set(mesh.faceVertices)
  const count = surfaceCount + mesh.vertexIds.length - surfaceVertices.size
  const vertexIds = new Uint32Array(count)
  const positions = new Float32Array(count * 3)
  const normals = new Float32Array(count * 3)
  const uv = new Float32Array(count * 2)
  const colors =
    mesh.colors || mesh.vertexColors
      ? new Float32Array(count * 3).fill(1)
      : undefined
  const tags: Record<number, string[]> = {}
  const origins: Record<number, string> = {}
  const pair = (a: number, b: number) =>
    Math.min(a, b) * mesh.vertexIds.length + Math.max(a, b)
  const surface = new Set<number>()
  const point = (vertex: number, target: Vector3) => {
    const i = vertex * 3
    return target.set(
      mesh.positions[i],
      mesh.positions[i + 1],
      mesh.positions[i + 2],
    )
  }
  const add = (vertex: number, index: number) => {
    const id = mesh.vertexIds[vertex]
    if (representative[vertex] === -1) {
      origins[index] = 'editable/' + id
      representative[vertex] = index
    }
    vertexIds[index] = id
    positions.set(
      mesh.positions.subarray(vertex * 3, vertex * 3 + 3),
      index * 3,
    )
    if (!colors) return
    if (
      mesh.colors &&
      index < surfaceCount &&
      Number.isFinite(mesh.colors[index * 4])
    )
      colors.set(mesh.colors.subarray(index * 4, index * 4 + 3), index * 3)
    else if (
      mesh.vertexColors &&
      Number.isFinite(mesh.vertexColors[vertex * 4])
    )
      colors.set(
        mesh.vertexColors.subarray(vertex * 4, vertex * 4 + 3),
        index * 3,
      )
  }
  const normal = new Vector3()
  const p = new Vector3()
  const q = new Vector3()
  mesh.faceIds.forEach((face, index) => {
    const begin = mesh.faceOffsets[index]
    const end = mesh.faceOffsets[index + 1]
    faceStart.set(face, begin)
    const faceTags = mesh.faceTags?.[index]
    if (faceTags) tags[face] = faceTags
    normal.set(0, 0, 0)
    for (let i = begin; i < end; i++) {
      const a = vertices.get(mesh.faceVertices[i])!
      const b = vertices.get(mesh.faceVertices[i + 1 < end ? i + 1 : begin])!
      surface.add(pair(a, b))
      normal.add(point(a, p).cross(point(b, q)))
    }
    normal.normalize()
    for (let i = begin; i < end; i++) {
      add(vertices.get(mesh.faceVertices[i])!, i)
      if (mesh.normals && Number.isFinite(mesh.normals[i * 3]))
        normals.set(mesh.normals.subarray(i * 3, i * 3 + 3), i * 3)
      else {
        normals[i * 3] = normal.x
        normals[i * 3 + 1] = normal.y
        normals[i * 3 + 2] = normal.z
      }
      if (mesh.uv && Number.isFinite(mesh.uv[i * 2]))
        uv.set(mesh.uv.subarray(i * 2, i * 2 + 2), i * 2)
    }
  })
  const triangleToFace = new Uint32Array(triangles.length / 4)
  const indices = new Uint32Array(triangleToFace.length * 3)
  triangleToFace.forEach((_, i) => {
    const face = triangles[4 * i]
    const base = faceStart.get(face)!
    triangleToFace[i] = face
    indices[3 * i] = base + triangles[4 * i + 1]
    indices[3 * i + 1] = base + triangles[4 * i + 2]
    indices[3 * i + 2] = base + triangles[4 * i + 3]
  })
  let next = surfaceCount
  mesh.vertexIds.forEach((_, vertex) => {
    if (representative[vertex] !== -1) return
    add(vertex, next)
    normals[next * 3 + 1] = 1
    next++
  })
  const edgeIds = new Uint32Array(mesh.edgeIds.length)
  const edgeEndpoints = new Uint32Array(mesh.edgeVertices.length)
  const used = new Uint8Array(mesh.vertexIds.length)
  let faceEdge = 0
  let looseEdge = surface.size
  mesh.edgeIds.forEach((id, index) => {
    const a = vertices.get(mesh.edgeVertices[index * 2])!
    const b = vertices.get(mesh.edgeVertices[index * 2 + 1])!
    const slot = surface.has(pair(a, b)) ? faceEdge++ : looseEdge++
    used[a] = used[b] = 1
    edgeIds[slot] = id
    edgeEndpoints[slot * 2] = representative[a]
    edgeEndpoints[slot * 2 + 1] = representative[b]
  })
  const isolated = Uint32Array.from(
    representative.filter((_, vertex) => !used[vertex]),
  )
  const loose = mesh.edgeIds.length - surface.size
  return {
    editable,
    vertexIds,
    edgeIds,
    positions,
    normals,
    uv,
    indices,
    triangleToFace,
    edgeEndpoints,
    tags,
    origins,
    ...(colors ? {colors} : {}),
    ...(loose || isolated.length
      ? {wires: {vertices: count - surfaceCount, edges: loose, isolated}}
      : {}),
  }
}

// Downstream solid-only modifiers consume a transient indexed view. The
// document retains the ordered polygon rings and the persistent ID space.
export function indexedTopology(p: Packet): IndexedMesh {
  const rows: IndexedMesh = [[], [], []]
  const groups = new Map<number, number>()
  for (let i = 0; i < p.positions.length / 3; i++) {
    const j = 3 * i,
      k = 2 * i
    rows[0].push([
      p.positions[j],
      p.positions[j + 1],
      p.positions[j + 2],
      p.uv[k],
      p.uv[k + 1],
      p.colors?.[j] ?? 1,
      p.colors?.[j + 1] ?? 1,
      p.colors?.[j + 2] ?? 1,
    ])
  }
  p.triangleToFace.forEach((face, i) => {
    if (!groups.has(face)) {
      groups.set(face, groups.size)
      rows[2].push(p.tags?.[face] ?? [])
    }
    rows[1].push([
      p.indices[3 * i],
      p.indices[3 * i + 1],
      p.indices[3 * i + 2],
      groups.get(face)!,
    ])
  })
  return rows
}
