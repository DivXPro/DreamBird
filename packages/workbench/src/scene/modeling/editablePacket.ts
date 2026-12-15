import type {EditableResult} from './editable'
import type {IndexedMesh} from './document'
import type {Packet} from './kernel'
import {Vector3} from 'three'

// One corner per face vertex keeps UV and normal seams independent of
// identity. Loose endpoints reuse surface corners for mixed wire/surface edits.
export function projectTopology(result: EditableResult): Packet {
  const {mesh, triangles} = result
  const vertices = new Map(mesh.vertices.map((v) => [v.id, v]))
  const faceStart = new Map<number, number>()
  const representative = new Map<number, number>()
  const vertexIds: number[] = [],
    positions: number[] = [],
    normals: number[] = [],
    uv: number[] = [],
    colors: number[] = []
  const tags: Record<number, string[]> = {},
    origins: Record<number, string> = {}
  const pair = (a: number, b: number) => (a < b ? a + ':' + b : b + ':' + a)
  const surface = new Set<string>()
  let colored = false
  function add(id: number, n: number[], t?: number[], c?: number[]) {
    const vertex = vertices.get(id)!
    if (!representative.has(id)) origins[vertexIds.length] = 'editable/' + id
    if (!representative.has(id)) representative.set(id, vertexIds.length)
    vertexIds.push(id)
    positions.push(...vertex.position)
    normals.push(...n)
    uv.push(...(t ?? [0, 0]))
    const color = c ?? vertex.color
    if (color) colored = true
    colors.push(...(color?.slice(0, 3) ?? [1, 1, 1]))
  }
  for (const f of mesh.faces) {
    faceStart.set(f.id, vertexIds.length)
    if (f.tags) tags[f.id] = f.tags
    const normal = new Vector3()
    const ring = f.vertices
    const p = new Vector3(),
      q = new Vector3()
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length]
      surface.add(pair(a, b))
      normal.add(
        p
          .fromArray(vertices.get(a)!.position)
          .cross(q.fromArray(vertices.get(b)!.position)),
      )
    })
    const flat = normal.normalize().toArray()
    ring.forEach((v, i) =>
      add(v, f.normals?.[i] ?? flat, f.uv?.[i], f.colors?.[i]),
    )
  }
  const indices = new Uint32Array(triangles.length * 3)
  const triangleToFace = new Uint32Array(triangles.length)
  triangles.forEach(([face, a, b, c], i) => {
    const base = faceStart.get(face)!
    indices.set([base + a, base + b, base + c], 3 * i)
    triangleToFace[i] = face
  })
  const surfaceCount = positions.length / 3
  for (const v of vertices.values())
    if (!representative.has(v.id)) add(v.id, [0, 1, 0])
  const edgeIds: number[] = [],
    endpoints: number[] = [],
    isolated: number[] = []
  const used = new Set<number>()
  const grouped = [...mesh.edges].sort(
    (a, b) =>
      Number(surface.has(pair(b.vertices[0], b.vertices[1]))) -
      Number(surface.has(pair(a.vertices[0], a.vertices[1]))),
  )
  for (const {
    id,
    vertices: [a, b],
  } of grouped) {
    used.add(a)
    used.add(b)
    edgeIds.push(id)
    endpoints.push(representative.get(a)!, representative.get(b)!)
  }
  for (const v of vertices.keys())
    if (!used.has(v)) isolated.push(representative.get(v)!)
  const loose = mesh.edges.length - surface.size
  return {
    editable: result,
    vertexIds: new Uint32Array(vertexIds),
    edgeIds: new Uint32Array(edgeIds),
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uv: new Float32Array(uv),
    indices,
    triangleToFace,
    edgeEndpoints: new Uint32Array(endpoints),
    tags,
    origins,
    ...(colored ? {colors: new Float32Array(colors)} : {}),
    ...(loose || isolated.length
      ? {
          wires: {
            vertices: vertexIds.length - surfaceCount,
            edges: loose,
            isolated: new Uint32Array(isolated),
          },
        }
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
