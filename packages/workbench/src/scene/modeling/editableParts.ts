// SPDX-License-Identifier: Apache-2.0
import {Matrix3, type Matrix4, Vector3, type Color} from 'three'
import type {Packet} from './kernel'
import type {MeshCommand} from './meshParts'
import {
  emptyTopology,
  topologyFromPacket,
  topologyShape,
  type EditableRecord,
  type ElementSet,
} from './editable'

type Source = {
  packet: Packet
  world: Matrix4
  roles: number[]
  tint?: Color
  selection?: ElementSet
  pick?: {mode: string; parts?: number[][]} | null
  ids?: number[]
}
type Mapping = Record<string, number>
const elements = (mesh: EditableRecord) =>
  [...mesh.vertices, ...mesh.edges, ...mesh.faces].map((e) => e.id)
const pair = (a: number, b: number) => (a < b ? a + ':' + b : b + ':' + a)

// Trace connectivity through authored edges only. Equal world positions may
// represent distinct vertices or disconnected copies of an entire shell.
function islands(mesh: EditableRecord) {
  const adj = new Map(mesh.vertices.map((v) => [v.id, [] as number[]]))
  for (const {
    vertices: [a, b],
  } of mesh.edges) {
    adj.get(a)!.push(b)
    adj.get(b)!.push(a)
  }
  const members = new Map<number, Set<number>>()
  const parts: Set<number>[] = []
  for (const {id} of mesh.vertices) {
    if (members.has(id)) continue
    if (parts.length === 64) return
    const part = new Set([id])
    parts.push(part)
    for (const v of part) {
      members.set(v, part)
      for (const neighbor of adj.get(v)!) part.add(neighbor)
    }
  }
  if (parts.length < 2) return
  for (const item of [...mesh.edges, ...mesh.faces])
    members.get(item.vertices[0])!.add(item.id)
  return parts
}

// A face owns its boundary. An edge owns both endpoints. Keep crossing
// edges and unselected faces intact, sharing copies of the boundary vertices
// between the output documents. Unrelated loose elements are never pruned.
function bySelection(mesh: EditableRecord, pick: ElementSet) {
  const vertices = new Set(pick.vertices)
  const edges = new Set(pick.edges)
  const faces = new Set(pick.faces)
  if (!vertices.size && !edges.size && !faces.size) return
  for (const [ids, items] of [
    [vertices, mesh.vertices],
    [edges, mesh.edges],
    [faces, mesh.faces],
  ] as const) {
    if (items.filter((x) => ids.has(x.id)).length !== ids.size) return
  }
  const keys = new Map<string, number>()
  for (const e of mesh.edges) {
    const [a, b] = e.vertices
    keys.set(pair(a, b), e.id)
    if (vertices.has(a) && vertices.has(b)) edges.add(e.id)
  }
  const target = new Set([...vertices, ...edges, ...faces])
  const rest = new Set<number>()
  for (const f of mesh.faces) {
    const boundary = f.vertices.map(
      (a, i) => keys.get(pair(a, f.vertices[(i + 1) % f.vertices.length]))!,
    )
    const side =
      faces.has(f.id) || boundary.every((e) => edges.has(e)) ? target : rest
    side.add(f.id)
    for (const edge of boundary) side.add(edge)
  }
  for (const edge of mesh.edges) {
    if (!target.has(edge.id)) rest.add(edge.id)
    for (const side of [target, rest])
      if (side.has(edge.id)) for (const id of edge.vertices) side.add(id)
  }
  for (const {id} of mesh.vertices) if (!target.has(id)) rest.add(id)
  if (!rest.size) return
  return [rest, target]
}

function append(
  out: EditableRecord,
  input: EditableRecord,
  transform?: Matrix4,
  tint?: Color,
) {
  const mapping: Mapping = {}
  for (const id of elements(input)) mapping[id] = transform ? out.nextId++ : id
  const reversed = transform && transform.determinant() < 0
  const normal = transform && new Matrix3().getNormalMatrix(transform)
  const order = <T>(items: T[]) => (reversed ? items.slice().reverse() : items)
  const color = ([r, g, b, a]: number[] = [1, 1, 1, 1]) => [
    r * tint!.r,
    g * tint!.g,
    b * tint!.b,
    a,
  ]
  for (const v of input.vertices) {
    out.vertices.push({
      ...v,
      id: mapping[v.id],
      position: transform
        ? new Vector3().fromArray(v.position).applyMatrix4(transform).toArray()
        : v.position,
      ...(tint ? {color: color(v.color)} : {}),
    })
  }
  for (const e of input.edges)
    out.edges.push({
      ...e,
      id: mapping[e.id],
      vertices: e.vertices.map((v) => mapping[v]),
    })
  for (const face of input.faces) {
    const f = {
      ...face,
      id: mapping[face.id],
      vertices: order(face.vertices.map((v) => mapping[v])),
    }
    if (f.colors)
      f.colors = order(tint ? f.colors.map((c) => color(c)) : f.colors)
    if (f.uv) f.uv = order(f.uv)
    if (f.normals)
      f.normals = order(
        normal
          ? f.normals.map((n) =>
              new Vector3()
                .fromArray(n)
                .applyNormalMatrix(normal)
                .toArray()
                .map((x) => x + 0),
            )
          : f.normals,
      )
    out.faces.push(f)
  }
  return mapping
}

// Coordinate lookup is confined to old packets whose wire validation
// guarantees a unique anchor. New selections always address persistent IDs.
function selectionOf(source: Source, mesh: EditableRecord): ElementSet {
  if (source.selection) return source.selection
  const mode = source.pick?.mode
  if (mode === 'vertex' || mode === 'edge') {
    if (source.packet.editable)
      return mode === 'edge' ? {edges: source.ids} : {vertices: source.ids}
    const points = new Map(mesh.vertices.map((v) => [v.position.join(), v.id]))
    const edges = new Map(
      mesh.edges.map((e) => [pair(e.vertices[0], e.vertices[1]), e.id]),
    )
    const ids = (source.pick?.parts ?? []).map((part) => {
      const a = points.get(part.slice(0, 3).join())
      if (mode === 'vertex') return a
      const b = points.get(part.slice(3).join())
      return a && b && edges.get(pair(a, b))
    })
    if (ids.some((x) => x === undefined)) return {}
    return mode === 'vertex'
      ? {vertices: ids as number[]}
      : {edges: ids as number[]}
  }
  if (source.packet.editable) return {faces: source.roles}
  const roles = new Set(source.roles)
  return {
    faces: mesh.faces
      .filter((f) => roles.has(Number(f.source)))
      .map((f) => f.id),
  }
}

export function editableParts(
  sources: Source[],
  mode: Exclude<MeshCommand, 'duplicate'>,
) {
  if (
    mode === 'join'
      ? sources.length < 2 || sources.length > 64
      : sources.length !== 1
  )
    return
  const {packet, world} = sources[0]
  const meshes = sources.map((s) => topologyFromPacket(s.packet))
  const base = meshes[0]
  const selected: number[] = []
  const originalRoles: number[][] = []
  const remaps: Mapping[] = []
  const shape = (mesh: EditableRecord) => ({
    ...topologyShape(mesh),
    ...(packet.offset ? {offset: packet.offset} : {}),
  })
  const generation = base.generation + 1
  if (mode === 'join') {
    if (
      sources.some(
        (s) =>
          !Number.isFinite(s.world.determinant()) || !s.world.determinant(),
      )
    )
      return
    const out = {...emptyTopology(), nextId: base.nextId, generation}
    const inverse = world.clone().invert()
    for (const [i, s] of sources.entries()) {
      const input = meshes[i]
      if (!input.vertices.length) return
      const map = append(
        out,
        input,
        i ? inverse.clone().multiply(s.world) : undefined,
        s.tint,
      )
      remaps.push(map)
      originalRoles.push(elements(input))
      const pick = selectionOf(s, input)
      for (const id of [
        ...(pick.faces ?? []),
        ...(pick.vertices ?? []),
        ...(pick.edges ?? []),
      ])
        selected.push(map[id])
    }
    return {shapes: [shape(out)], selected, originalRoles, remaps}
  }
  const first = sources[0]
  const selection = selectionOf(first, base)
  const groups = mode === 'loose' ? islands(base) : bySelection(base, selection)
  if (!groups) return
  const shapes = groups.map((group, i) => {
    originalRoles.push([...group])
    remaps.push(Object.fromEntries([...group].map((id) => [id, id])))
    if (!i)
      selected.push(
        ...[
          ...(selection.faces ?? []),
          ...(selection.edges ?? []),
          ...(selection.vertices ?? []),
        ].filter((id) => group.has(id)),
      )
    const keep = (item: {id: number}) => group.has(item.id)
    return shape({
      ...base,
      generation,
      vertices: base.vertices.filter(keep),
      edges: base.edges.filter(keep),
      faces: base.faces.filter(keep),
    })
  })
  return {shapes, selected, originalRoles, remaps}
}
