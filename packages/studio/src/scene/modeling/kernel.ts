import {constructionVertices} from './references'
import {
  box,
  booleanOps,
  type Effect,
  validSize,
  validPoints,
  fits,
  type Dimensions,
  type Shape,
  type Offset,
} from './document'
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
export type Packet = {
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
  release(): void
}
export class InvalidGeometry extends Error {
  constructor(readonly crossing?: [number, number]) {
    super('Invalid geometry')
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
function applyEffect(api: Exports, packet: Packet, effect: Effect) {
  const n = packet.indices.length
  const tool =
    effect.kind === 'boolean'
      ? effect.triangles
      : effect.kind === 'move'
        ? [...effect.anchors, ...effect.delta]
        : effect.anchors
  const count = 3 * n + tool.length
  if (n > 16384 * 3 || count % 3) throw new InvalidGeometry()
  const start = api.reserve_stream(count / 3) >>> 0
  if (!start || start % 8 || start + count * 8 > api.memory.buffer.byteLength)
    throw new InvalidGeometry()
  const view = new Float64Array(api.memory.buffer, start, count)
  packet.indices.forEach((v, i) => {
    for (let k = 0; k < 3; k++) view[i * 3 + k] = packet.positions[3 * v + k]
  })
  view.set(tool, n * 3)
  const op =
    effect.kind === 'boolean'
      ? booleanOps.indexOf(effect.operation)
      : effect.kind === 'move'
        ? 3
        : 4
  return api.modify(op, n) >>> 0
}
export function bindKernel(instance: WebAssembly.Instance) {
  const api = instance.exports as unknown as Exports
  if (api.abi_version() !== 5) throw new Error('Unsupported modeling ABI')
  return (size: Dimensions, shape: Shape = box): Packet => {
    if (!validSize(size)) throw new InvalidGeometry()
    const read = (ptr: number, modified: boolean): Packet => {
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
        bytes !== 4 * (3 + 8 * v + 4 * t + 2 * e)
      )
        throw new Error('Invalid modeling layout')
      const data = memory.slice(ptr + 12, ptr + bytes)
      const packet = {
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
      const base = shape.bevelDisabled ? {...shape, bevel: undefined} : shape
      let packet = read(solve(api, size, base) >>> 0, false)
      // For the same cutter B, (A − B) ∪ B = A ∪ B and
      // (A ∪ B) − B = A − B. Avoid re-intersecting rounded coincident
      // faces. Still validate every preceding operation in stack order.
      let prior: {tool: number[]; input: Packet} | undefined
      let features: ReturnType<typeof constructionVertices> | undefined
      for (let effect of shape.effects ?? []) {
        if (!effect.enabled) continue
        if (effect.kind !== 'boolean' && effect.refs) {
          const available = (features ??= constructionVertices(shape, size))
          effect = {
            ...effect,
            anchors: effect.refs.flatMap((id) => {
              const v = available.get(id)
              if (!v) throw new InvalidGeometry()
              return v
            }),
          }
        }
        if (effect.kind === 'boolean' && effect.operation !== 'intersection') {
          if (
            prior &&
            prior.tool.length === effect.triangles.length &&
            prior.tool.every((x, i) => effect.triangles[i] === x)
          )
            packet = prior.input
          prior = {tool: effect.triangles, input: packet}
        } else prior = undefined
        packet = read(applyEffect(api, packet, effect), true)
      }
      return packet
    } finally {
      api.release()
    }
  }
}
