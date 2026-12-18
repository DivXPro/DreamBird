import {maxTriangles} from './limits'
import {type Color, Matrix4, Vector3} from 'three'
import {type IndexedMesh, type Shape} from './document'
import {patchStart, type Packet} from './kernel'

export type MeshCommand = 'join' | 'selected' | 'loose' | 'duplicate'
type Source = {packet: Packet; world: Matrix4; roles: number[]; tint?: Color}

// UV and normal seams duplicate render vertices. Use the same f32 position
// identity as the kernel for connectivity, including interior face vertices.
function islands(packet: Packet) {
  const {indices, positions, triangleToFace} = packet
  const parent = triangleToFace.map((_, i) => i)
  function root(i: number) {
    while (i !== parent[i]) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  const first = new Map<string, number>()
  indices.forEach((v, i) => {
    const key = positions.subarray(3 * v, 3 * v + 3).join()
    const t = Math.floor(i / 3)
    const previous = first.get(key)
    if (previous === undefined) first.set(key, t)
    else parent[root(t)] = root(previous)
  })
  const parts = new Map<number, number[]>()
  parent.forEach((_, i) => {
    const id = root(i)
    if (!parts.has(id)) parts.set(id, [])
    parts.get(id)!.push(i)
  })
  return Array.from(parts.values())
}

function append(
  [vertices, triangles, tags]: IndexedMesh,
  packet: Packet,
  subset: number[],
  transform = new Matrix4(),
  tint?: Color,
) {
  const reverse = transform.determinant() < 0
  const faces = new Map<number, number>()
  const corners = new Map<number, number>()
  const p = new Vector3()
  function vertex(v: number) {
    const old = corners.get(v)
    if (old !== undefined) return old
    p.fromArray(packet.positions, 3 * v).applyMatrix4(transform)
    const i = vertices.length
    vertices.push([
      Math.fround(p.x),
      Math.fround(p.y),
      Math.fround(p.z),
      packet.uv[2 * v],
      packet.uv[2 * v + 1],
      Math.fround((packet.colors?.[3 * v] ?? 1) * (tint?.r ?? 1)),
      Math.fround((packet.colors?.[3 * v + 1] ?? 1) * (tint?.g ?? 1)),
      Math.fround((packet.colors?.[3 * v + 2] ?? 1) * (tint?.b ?? 1)),
    ])
    corners.set(v, i)
    return i
  }
  for (const t of subset) {
    const role = packet.triangleToFace[t]
    if (!faces.has(role)) {
      faces.set(role, tags.length)
      tags.push(packet.tags?.[role] ?? [])
    }
    const a = vertex(packet.indices[3 * t])
    const b = vertex(packet.indices[3 * t + 1])
    const c = vertex(packet.indices[3 * t + 2])
    triangles.push([a, reverse ? c : b, reverse ? b : c, faces.get(role)!])
  }
  return faces
}

export function meshParts(
  sources: Source[],
  mode: Exclude<MeshCommand, 'duplicate'>,
) {
  if (
    !sources.length ||
    (mode === 'join' ? sources.length < 2 : sources.length !== 1)
  )
    return
  const {packet, world, roles} = sources[0]
  const blank = (): IndexedMesh => [[], [], []]
  const base = blank()
  const parts = [base]
  const selected: number[] = []
  const originalRoles: number[][] = []
  function remember(mapping: Map<number, number>, wanted: number[]) {
    originalRoles.push(Array.from(mapping.keys()))
    for (const role of wanted) {
      const id = mapping.get(role)
      if (id !== undefined) selected.push(patchStart + id)
    }
  }
  const all = (p: Packet) => Array.from(p.triangleToFace.keys())
  if (mode === 'join') {
    if (
      sources.some(
        ({world}) =>
          !Number.isFinite(world.determinant()) || world.determinant() === 0,
      ) ||
      sources.reduce((sum, s) => sum + s.packet.triangleToFace.length, 0) >
        maxTriangles
    )
      return
    const inverse = world.clone().invert()
    sources.forEach((s, i) => {
      const transform = i ? inverse.clone().multiply(s.world) : undefined
      remember(
        append(base, s.packet, all(s.packet), transform, s.tint),
        s.roles,
      )
    })
  } else if (mode === 'loose') {
    const groups = islands(packet)
    if (groups.length < 2 || groups.length > 64) return
    groups.forEach((group, i) => {
      const data = i === 0 ? base : blank()
      remember(append(data, packet, group), i ? [] : roles)
      if (i) parts.push(data)
    })
  } else {
    const wanted = new Set(roles)
    const target: number[] = []
    const rest: number[] = []
    packet.triangleToFace.forEach((role, i) =>
      (wanted.has(role) ? target : rest).push(i),
    )
    if (!target.length || !rest.length) return
    remember(append(base, packet, rest), [])
    const part = blank()
    remember(append(part, packet, target), [])
    parts.push(part)
  }
  return {
    shapes: parts.map(
      (data): Shape => ({
        kind: 'mesh',
        data,
        ...(packet.offset ? {offset: packet.offset} : {}),
      }),
    ),
    selected,
    originalRoles,
  }
}
