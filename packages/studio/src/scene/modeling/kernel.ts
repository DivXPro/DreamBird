import {
  box,
  validSize,
  validPoints,
  fits,
  type Dimensions,
  type Shape,
} from './document'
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
  evaluate_opening(
    w: number,
    h: number,
    d: number,
    width: number,
    height: number,
    x: number,
    sill: number,
  ): number
  reserve_points(n: number): number
  evaluate_profile(height: number): number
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
    return api.evaluate_profile(h)
  }
  const cut = shape.opening
  if (cut && !fits({width: w, height: h, depth: d}, cut))
    throw new InvalidGeometry()
  return cut?.enabled
    ? api.evaluate_opening(
        w,
        h,
        d,
        cut.width,
        cut.height,
        cut.centerX,
        cut.bottom,
      )
    : api.evaluate_box(w, h, d)
}
export function bindKernel(instance: WebAssembly.Instance) {
  const api = instance.exports as unknown as Exports
  if (api.abi_version() !== 2) throw new Error('Unsupported modeling ABI')
  return (size: Dimensions, shape: Shape = box): Packet => {
    if (!validSize(size)) throw new InvalidGeometry()
    try {
      const ptr = solve(api, size, shape) >>> 0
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
        positions: new Float32Array(data, 0, 3 * v),
        normals: new Float32Array(data, 12 * v, 3 * v),
        uv: new Float32Array(data, 24 * v, 2 * v),
        indices: new Uint32Array(data, 32 * v, 3 * t),
        triangleToFace: new Uint32Array(data, 32 * v + 12 * t, t),
        edgeEndpoints: new Uint32Array(data, 32 * v + 16 * t, 2 * e),
      }
      if (
        !packet.positions.every(Number.isFinite) ||
        !packet.normals.every(Number.isFinite) ||
        !packet.uv.every(Number.isFinite) ||
        packet.indices.some((i) => i >= v) ||
        packet.edgeEndpoints.some((i) => i >= v) ||
        packet.triangleToFace.some(
          (i) =>
            i >= faceRoles.length &&
            !(
              shape.kind === 'profile' &&
              i >= 16 &&
              i < 16 + shape.points.length
            ),
        )
      )
        throw new Error('Invalid modeling buffers')
      return packet
    } finally {
      api.release()
    }
  }
}
