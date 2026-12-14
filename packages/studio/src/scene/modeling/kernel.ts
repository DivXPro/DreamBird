import {constructionVertices} from './references'
import {
  box,
  profileXZ,
  stackConflict,
  validEffect,
  patternKinds,
  booleanOps,
  type Effect,
  validSize,
  validPoints,
  fits,
  type Dimensions,
  type Shape,
  type Offset,
} from './document'
// Worker messages and WASM opcodes are versioned together.
export const modelingProtocol = 12
export const patchStart = 65536
export const bevelStart = 8192
export const profileSideStart = 512
export const faceRoles = [
  'front',
  'back',
  'right',
  'left',
  'top',
  'bottom',
  'jambLeft',
  'jambRight',
  'lintel',
  'sill',
] as const
export const outputFormats = [
  'json',
  'svg',
  'png',
  'obj',
  'stl',
  '3mf',
  'step',
  'glb',
] as const
export type GeometryRequest = {
  format: (typeof outputFormats)[number]
  height?: number
  peer?: number[]
}
export type Packet = {
  colors?: Float32Array
  artifact?: Uint8Array
  offset?: Offset
  positions: Float32Array
  normals: Float32Array
  uv: Float32Array
  indices: Uint32Array
  triangleToFace: Uint32Array
  edgeEndpoints: Uint32Array
}
type Exports = {
  memory: WebAssembly.Memory
  abi_version(): number
  packet_bytes(): number
  crossing_edges(): number
  evaluate_box(w: number, h: number, d: number): number
  reserve_openings(n: number): number
  evaluate_wall(w: number, h: number, d: number): number
  reserve_points(n: number): number
  evaluate_profile(height: number, bevel: number): number
  evaluate_bevel(w: number, h: number, d: number, bevel: number): number
  reserve_stream(n: number): number
  modify(op: number, split: number): number
  reserve_recipe(length: number): number
  evaluate_recipe(previous: number, asset: number, format: number): number
  geometry_output(
    previous: number,
    kind: number,
    height: number,
    peerPoints: number,
  ): number
  response_ptr(): number
  response_bytes(): number
  release(): void
}
export class InvalidGeometry extends Error {
  constructor(
    readonly crossing?: [number, number],
    readonly effectId?: string,
    readonly detail?: string,
  ) {
    super(detail ?? 'Invalid geometry')
  }
}
function solve(
  api: Exports,
  {width: w, height: h, depth: d}: Dimensions,
  shape: Shape,
) {
  if (shape.kind === 'profile') {
    if (!validPoints(shape.points)) throw new InvalidGeometry()
    const n = shape.points.length
    const ptr = api.reserve_points(n) >>> 0
    if (!ptr || ptr % 8 || ptr + 16 * n > api.memory.buffer.byteLength)
      throw new Error('Invalid profile input slot')
    const view = new Float64Array(api.memory.buffer, ptr, n * 2)
    shape.points.forEach(({x, z}, i) => {
      view[i * 2] = x
      view[i * 2 + 1] = z
    })
    return api.evaluate_profile(h, shape.bevel ?? 0)
  }
  const cuts = shape.openings ?? []
  if (!fits({width: w, height: h, depth: d}, cuts)) throw new InvalidGeometry()
  const enabled = cuts.filter((c) => c.enabled)
  if (!enabled.length)
    return shape.bevel
      ? api.evaluate_bevel(w, h, d, shape.bevel)
      : api.evaluate_box(w, h, d)
  const ptr = api.reserve_openings(enabled.length) >>> 0
  if (
    !ptr ||
    ptr % 8 ||
    ptr + 32 * enabled.length > api.memory.buffer.byteLength
  )
    throw new Error('Invalid opening input slot')
  const view = new Float64Array(api.memory.buffer, ptr, enabled.length * 4)
  enabled.forEach((c, i) =>
    view.set([c.width, c.height, c.centerX, c.bottom], i * 4),
  )
  return shape.bevel
    ? api.evaluate_bevel(w, h, d, shape.bevel)
    : api.evaluate_wall(w, h, d)
}
// A flat rim and its inner face share vertices. Match a complete patch,
// then pass only its triangles to the half-edge operator.
function faceRolesFor(packet: Packet, anchors: number[], sizes: number[]) {
  const patches = new Map<number, Set<string>>()
  packet.triangleToFace.forEach((role, i) => {
    let patch = patches.get(role)
    if (!patch) patches.set(role, (patch = new Set()))
    for (let j = 0; j < 3; j++) {
      const v = packet.indices[i * 3 + j] * 3
      patch.add(packet.positions.subarray(v, v + 3).join())
    }
  })
  // Resolve the full vertex sets once, including repeated vertices on
  // shared boundaries. Never guess when two patches match the same set.
  const lookup = new Map<string, number | null>()
  for (const [role, points] of patches) {
    const key = Array.from(points).sort().join('|')
    lookup.set(key, lookup.has(key) ? null : role)
  }
  let pos = 0
  const roles = sizes.map((size) => {
    if (!Number.isInteger(size) || size < 3 || pos + size * 3 > anchors.length)
      throw new InvalidGeometry()
    const points: string[] = []
    for (let i = 0; i < size; i++, pos += 3)
      points.push(anchors.slice(pos, pos + 3).join())
    const role = lookup.get(points.sort().join('|'))
    if (role == null) throw new InvalidGeometry()
    return role
  })
  if (pos !== anchors.length || new Set(roles).size !== roles.length)
    throw new InvalidGeometry()
  return roles
}
function faceTriangles(
  packet: Packet,
  anchors: number[],
  sizes = [anchors.length / 3],
) {
  const selected = new Set(faceRolesFor(packet, anchors, sizes))
  const triangles: number[] = []
  packet.triangleToFace.forEach((role, i) => {
    if (selected.has(role)) triangles.push(i, 0, 0)
  })
  return triangles
}
function bytes(api: Exports, n: number) {
  const ptr = api.reserve_recipe(n) >>> 0
  if (!ptr || ptr + n > api.memory.buffer.byteLength)
    throw new InvalidGeometry()
  return new Uint8Array(api.memory.buffer, ptr, n)
}
function response(api: Exports, ok: boolean) {
  const ptr = api.response_ptr() >>> 0
  const n = api.response_bytes() >>> 0
  if (
    !ptr ||
    !n ||
    n > 32 * 1024 * 1024 ||
    ptr + n > api.memory.buffer.byteLength
  )
    throw new InvalidGeometry()
  const data = new Uint8Array(api.memory.buffer, ptr, n)
  if (!ok)
    throw new InvalidGeometry(
      undefined,
      undefined,
      new TextDecoder().decode(data.subarray(0, 1024)),
    )
  return data.slice()
}
function upstream(api: Exports, packet: Packet) {
  const n = packet.indices.length
  if (!n || n > 16384 * 3) throw new InvalidGeometry()
  const start = api.reserve_stream((4 * n) / 3) >>> 0
  if (!start || start % 8 || start + 32 * n > api.memory.buffer.byteLength)
    throw new InvalidGeometry()
  const view = new Float64Array(api.memory.buffer, start, 4 * n)
  packet.indices.forEach((v, i) => {
    for (let k = 0; k < 3; k++) view[3 * i + k] = packet.positions[3 * v + k]
  })
  packet.triangleToFace.forEach((face, i) => {
    view[3 * n + 3 * i] = face
  })
}
function recipe(
  api: Exports,
  packet: Packet,
  e: Extract<Effect, {kind: 'recipe'}>,
  previous: boolean,
) {
  if (!validEffect(e)) throw new InvalidGeometry()
  if (!previous && !e.asset) upstream(api, packet)
  const text = new TextEncoder().encode(e.code)
  let binary = ''
  if (e.asset) {
    try {
      binary = atob(e.asset.data)
    } catch {
      throw new InvalidGeometry()
    }
  }
  const view = bytes(api, binary.length + text.length)
  for (let i = 0; i < binary.length; i++) view[i] = binary.charCodeAt(i)
  view.set(text, binary.length)
  const ptr =
    api.evaluate_recipe(
      Number(previous),
      binary.length,
      e.asset ? ['glb', 'obj', 'stl'].indexOf(e.asset.format) : 0,
    ) >>> 0
  if (!ptr) response(api, false)
  return ptr
}
function artifact(
  api: Exports,
  packet: Packet,
  previous: boolean,
  request: GeometryRequest,
) {
  if (!previous) upstream(api, packet)
  const peer = request.peer ?? []
  if (
    peer.length % 9 ||
    peer.length > 16384 * 9 ||
    !peer.every(Number.isFinite)
  )
    throw new InvalidGeometry()
  if (peer.length)
    bytes(api, 8 * peer.length).set(
      new Uint8Array(new Float64Array(peer).buffer),
    )
  const ok = api.geometry_output(
    Number(previous),
    outputFormats.indexOf(request.format),
    request.height ?? 0,
    peer.length / 3,
  )
  return response(api, !!ok)
}
function applyEffect(
  api: Exports,
  packet: Packet,
  effect: Exclude<Effect, {kind: 'recipe'}>,
  shape: Shape,
  size: Dimensions,
) {
  const n = packet.indices.length
  let op: number, tool: number[]
  switch (effect.kind) {
    case 'mirror':
      op = 11
      tool = [
        'XYZ'.indexOf(effect.axis),
        effect.keep ? 2 : 1,
        effect.offset,
        0,
        0,
        0,
      ]
      break
    case 'linearArray':
      op = 12
      tool = ['XYZ'.indexOf(effect.axis), effect.count, effect.spacing, 0, 0, 0]
      break
    case 'radialArray':
      op = 13
      tool = [
        'XYZ'.indexOf(effect.axis),
        effect.count,
        effect.radius,
        effect.step,
        0,
        0,
      ]
      break
    case 'sweep':
    case 'loft':
    case 'bezierSweep':
    case 'arcSweep':
    case 'nurbsSweep':
    case 'compositeSweep':
    case 'revolve': {
      op = {
        sweep: 14,
        loft: 15,
        bezierSweep: 16,
        arcSweep: 17,
        revolve: 18,
        nurbsSweep: 19,
        compositeSweep: 20,
      }[effect.kind]
      const base = profileXZ(shape, size)
      const n = base.length / 2
      const segments = 'segments' in effect ? effect.segments : 0
      // Revolves may collapse axis vertices and omit caps. Their exact
      // triangle budget is checked in the kernel after inspecting the profile.
      if (effect.kind !== 'revolve') {
        const spans =
          effect.kind === 'loft'
            ? effect.levels.length
            : effect.kind === 'sweep'
              ? effect.path.length / 3
              : segments
        if (2 * n * (spans + 1) - 4 > 16384) throw new InvalidGeometry()
      }
      const data = [n, segments, effect.kind === 'revolve' ? effect.angle : 0]
      if (effect.kind === 'revolve') data.push(effect.radius, 0, 0)
      for (let i = 0; i < base.length; i += 2)
        data.push(base[i], 0, base[i + 1])
      if (effect.kind === 'nurbsSweep') {
        data.push(
          effect.degree,
          effect.weights.length,
          0,
          0,
          0,
          0,
          ...effect.path,
        )
        for (const w of effect.weights) data.push(w, 0, 0)
        for (const u of effect.knots) data.push(u, 0, 0)
      } else if ('path' in effect) data.push(...effect.path)
      if (effect.kind === 'loft')
        for (const level of effect.levels) {
          const points = level.points ?? base
          if (points.length !== base.length) throw new InvalidGeometry()
          for (let i = 0; i < base.length; i += 2)
            data.push(
              level.x + points[i] * level.sx,
              level.y,
              level.z + points[i + 1] * level.sz,
            )
        }
      const ptr = api.reserve_stream(data.length / 3) >>> 0
      if (
        !ptr ||
        ptr % 8 ||
        ptr + data.length * 8 > api.memory.buffer.byteLength
      )
        throw new InvalidGeometry()
      new Float64Array(api.memory.buffer, ptr, data.length).set(data)
      return api.modify(op, 0) >>> 0
    }
    case 'boolean':
      op = booleanOps.indexOf(effect.operation)
      tool = effect.triangles
      break
    case 'rotate':
    case 'scale':
      op = effect.kind === 'rotate' ? 23 : 24
      tool = [
        ...effect.anchors,
        effect.axis === 'XYZ' ? 3 : 'XYZ'.indexOf(effect.axis),
        effect.kind === 'rotate' ? effect.angle : effect.factor,
        0,
      ]
      break
    case 'planeCut':
      op = 25
      tool = ['XYZ'.indexOf(effect.axis), effect.offset, 0]
      break
    case 'move':
      op = 3
      tool = [...effect.anchors, ...effect.delta]
      break
    case 'split':
      op = 4
      tool = effect.anchors
      break
    case 'faceDetail':
      op = 5
      tool = [
        ...faceTriangles(packet, effect.anchors, effect.parts),
        effect.inset,
        effect.depth,
        0,
      ]
      break
    case 'bevelEdges':
      op = 7
      tool = [...effect.anchors, effect.width, 0, 0]
      break
    case 'loopCut':
      op = 8
      tool = [...effect.anchors, effect.ratio, 0, 0]
      break
    case 'weld':
      op = 9
      tool = effect.anchors
      break
    case 'bridge': {
      op = 10
      tool = [
        ...faceRolesFor(packet, effect.anchors, [
          effect.firstSize,
          effect.anchors.length / 3 - effect.firstSize,
        ]),
        0,
      ]
      break
    }
    case 'shell':
      op = 21
      tool = [
        faceRolesFor(packet, effect.anchors, [effect.anchors.length / 3])[0],
        effect.thickness,
        0,
      ]
      break
    case 'fillet':
      op = 22
      tool = [...effect.anchors, effect.radius, effect.segments, 0]
      break
    case 'edgeBevel':
      op = 6
      tool = [...effect.anchors, effect.width, 0, 0]
      break
  }
  // Region operators need explicit patch IDs to traverse a flat edge loop
  // without mistaking the render triangulation for editable edges.
  const prefix = op >= 3 ? n : 0
  const count = 3 * n + prefix + tool.length
  if (n > 16384 * 3 || count % 3) throw new InvalidGeometry()
  const start = api.reserve_stream(count / 3) >>> 0
  if (!start || start % 8 || start + count * 8 > api.memory.buffer.byteLength)
    throw new InvalidGeometry()
  const view = new Float64Array(api.memory.buffer, start, count)
  packet.indices.forEach((v, i) => {
    for (let k = 0; k < 3; k++) view[i * 3 + k] = packet.positions[3 * v + k]
  })
  if (prefix)
    packet.triangleToFace.forEach((role, i) => {
      view[n * 3 + i * 3] = role
    })
  view.set(tool, n * 3 + prefix)
  return api.modify(op, n) >>> 0
}
// Keep one bounded prefix per worker. Each stage depends on every previous
// stage, so the first mismatch discards all later entries. The last packet
// must never be cached: postMessage transfers its underlying ArrayBuffer.
type Checkpoint = {key: string; packet: Packet; bytes: number}
function replay(prefix: Checkpoint[], last: number, budget: number) {
  let index = 0
  return (input: unknown, evaluate: () => Packet): Packet => {
    if (index === last || budget <= 0) {
      prefix.length = index
      return evaluate()
    }
    const key = JSON.stringify(input)
    const hit = prefix[index]
    if (hit?.key === key) {
      index++
      budget -= hit.bytes
      return hit.packet
    }
    prefix.length = index
    const packet = evaluate()
    const bytes = packet.positions.buffer.byteLength + key.length * 2
    if (bytes <= budget) {
      prefix.push({key, packet, bytes})
      index++
      budget -= bytes
    } else budget = 0
    return packet
  }
}

export function bindKernel(
  instance: WebAssembly.Instance,
  cacheBytes = 8 * 1024 * 1024,
) {
  const prefix: Checkpoint[] = []
  const api = instance.exports as unknown as Exports
  if (api.abi_version() !== modelingProtocol)
    throw new Error('Unsupported modeling ABI')
  return (
    size: Dimensions,
    shape: Shape = box,
    request?: GeometryRequest,
  ): Packet => {
    if (!validSize(size)) throw new InvalidGeometry()
    const read = (ptr: number, modified: boolean, colored = false): Packet => {
      if (!ptr) {
        const edges = api.crossing_edges() >>> 0
        if (edges && shape.kind === 'profile') {
          const [a, b] = new Uint32Array(api.memory.buffer, edges, 2)
          if (a < b && b < shape.points.length)
            throw new InvalidGeometry([a, b])
        }
        throw new InvalidGeometry()
      }
      const bytes = api.packet_bytes() >>> 0
      const memory = api.memory.buffer
      if (
        ptr % 4 ||
        bytes < 12 ||
        bytes > 32 * 1024 * 1024 ||
        ptr + bytes > memory.byteLength
      )
        throw new Error('Invalid modeling result')
      const [v, t, e] = new Uint32Array(memory, ptr, 3)
      if (
        !v ||
        !t ||
        t > 250000 ||
        !e ||
        bytes !== 4 * (3 + (colored ? 11 : 8) * v + 4 * t + 2 * e)
      )
        throw new Error('Invalid modeling layout')
      const data = memory.slice(ptr + 12, ptr + bytes)
      const packet: Packet = {
        ...(colored
          ? {colors: new Float32Array(data, 32 * v + 16 * t + 8 * e, 3 * v)}
          : {}),
        offset: shape.offset,
        positions: new Float32Array(data, 0, 3 * v),
        normals: new Float32Array(data, 12 * v, 3 * v),
        uv: new Float32Array(data, 24 * v, 2 * v),
        indices: new Uint32Array(data, 32 * v, 3 * t),
        triangleToFace: new Uint32Array(data, 32 * v + 12 * t, t),
        edgeEndpoints: new Uint32Array(data, 32 * v + 16 * t, 2 * e),
      }
      const end =
        shape.kind === 'box'
          ? 6 + 4 * (shape.openings ?? []).filter((c) => c.enabled).length
          : 6
      if (
        (packet.colors && !packet.colors.every(Number.isFinite)) ||
        !packet.positions.every(Number.isFinite) ||
        !packet.normals.every(Number.isFinite) ||
        !packet.uv.every(Number.isFinite) ||
        packet.indices.some((i) => i >= v) ||
        packet.edgeEndpoints.some((i) => i >= v) ||
        packet.triangleToFace.some((i) =>
          modified
            ? i < patchStart || i >= patchStart + t
            : i >= end &&
              !(
                shape.bevel &&
                i >= bevelStart &&
                i <
                  bevelStart + (shape.kind === 'box' ? 20 : shape.points.length)
              ) &&
              !(
                shape.kind === 'profile' &&
                i >= profileSideStart &&
                i < profileSideStart + shape.points.length
              ),
        )
      )
        throw new Error('Invalid modeling buffers')
      return packet
    }
    try {
      const conflict = stackConflict(shape)
      if (conflict) throw new InvalidGeometry(undefined, conflict)
      const {effects, ...base} = shape
      if (base.bevelDisabled) base.bevel = undefined
      const active = effects?.filter((e) => e.enabled) ?? []
      // Sculta retains analytic surfaces and face attributes in Rust. Do
      // not replay just their render buffers into a subsequent recipe.
      const firstRecipe = active.findIndex((e) => e.kind === 'recipe')
      const stage = replay(
        prefix,
        firstRecipe < 0 ? active.length : firstRecipe,
        cacheBytes,
      )
      let previousRecipe = false
      let packet = stage([size, base], () =>
        read(solve(api, size, base) >>> 0, false),
      )
      // For the same cutter B, (A − B) ∪ B = A ∪ B and
      // (A ∪ B) − B = A − B. Avoid re-intersecting rounded coincident
      // faces. Still validate every preceding operation in stack order.
      let prior: {tool: number[]; input: Packet} | undefined
      for (let effect of active) {
        try {
          if (
            (patternKinds.some((k) => k === effect.kind) ||
              effect.kind === 'shell' ||
              effect.kind === 'planeCut' ||
              effect.kind === 'rotate' ||
              effect.kind === 'scale' ||
              effect.kind === 'fillet') &&
            !validEffect(effect)
          )
            throw new InvalidGeometry()
          if ('refs' in effect && effect.refs) {
            const available = constructionVertices(shape, size, effect.id)
            effect = {
              ...effect,
              anchors: effect.refs.flatMap((id) => {
                const v = available.get(id)
                if (!v) throw new InvalidGeometry()
                return v
              }),
            }
          }
          if (
            effect.kind === 'boolean' &&
            effect.operation !== 'intersection'
          ) {
            const triangles = effect.triangles
            if (
              prior &&
              prior.tool.length === effect.triangles.length &&
              prior.tool.every((x, i) => triangles[i] === x)
            )
              packet = prior.input
            prior = {tool: effect.triangles, input: packet}
          } else prior = undefined
          const step = effect
          if (step.kind === 'recipe') {
            packet = stage(step, () =>
              read(recipe(api, packet, step, previousRecipe), true, true),
            )
            previousRecipe = true
          } else {
            packet = stage(step, () =>
              read(applyEffect(api, packet, step, shape, size), true),
            )
            previousRecipe = false
          }
        } catch (error) {
          if (error instanceof InvalidGeometry)
            throw new InvalidGeometry(error.crossing, effect.id, error.detail)
          throw error
        }
      }
      if (request)
        packet.artifact = artifact(api, packet, previousRecipe, request)
      return packet
    } finally {
      api.release()
    }
  }
}
