import {validSize, type Dimensions} from './document'

export const faceRoles = [
  'front',
  'back',
  'right',
  'left',
  'top',
  'bottom',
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
  evaluate_box(width: number, height: number, depth: number): number
  release(): void
}

export function bindKernel(instance: WebAssembly.Instance) {
  const api = instance.exports as unknown as Exports
  const bytes = 1056
  if (api.abi_version() !== 1 || api.packet_bytes() !== bytes)
    throw new Error('Unsupported modeling ABI')
  return (size: Dimensions): Packet => {
    if (!validSize(size)) throw new RangeError('Invalid box dimensions')
    try {
      const ptr = api.evaluate_box(size.width, size.height, size.depth) >>> 0
      const memory = api.memory.buffer
      if (!ptr || ptr % 4 || ptr + bytes > memory.byteLength)
        throw new Error('Invalid modeling result')
      // Copy once after evaluation (memory may grow), then transfer this whole buffer.
      const data = memory.slice(ptr, ptr + bytes)
      const packet = {
        positions: new Float32Array(data, 0, 72),
        normals: new Float32Array(data, 288, 72),
        uv: new Float32Array(data, 576, 48),
        indices: new Uint32Array(data, 768, 36),
        triangleToFace: new Uint32Array(data, 912, 12),
        edgeEndpoints: new Uint32Array(data, 960, 24),
      }
      if (
        !packet.positions.every(Number.isFinite) ||
        !packet.normals.every(Number.isFinite) ||
        !packet.uv.every(Number.isFinite) ||
        packet.indices.some((i) => i >= 24) ||
        packet.edgeEndpoints.some((i) => i >= 24) ||
        packet.triangleToFace.some((i) => i >= faceRoles.length)
      )
        throw new Error('Invalid modeling buffers')
      return packet
    } finally {
      api.release()
    }
  }
}
