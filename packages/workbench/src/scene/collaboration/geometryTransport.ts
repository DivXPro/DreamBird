import {
  type createGeometryRetention,
  fitsExpandedScene,
  maxSceneBytes as maxBytes,
  createGeometryDecoder,
  type VerifiedBlock,
  packGeometry,
  verifyGeometryBlock,
} from './geometryAssets'
import type {SharedResult, SharedSnapshot} from './shared'

export const geometryMime = 'application/vnd.dreambird.geometry-v1'
const maxCached = 1024
const utf8 = new TextEncoder()

export function fitsSnapshot(
  snapshot: SharedSnapshot,
  retention?: ReturnType<typeof createGeometryRetention>,
) {
  const fits = retention?.fits ?? fitsExpandedScene
  if (!fits({ok: true, snapshot})) return false
  const chunks: [string, number][] = []
  let length = 0
  const value = packGeometry(
    {ok: true, snapshot},
    (id, bytes) => {
      chunks.push([id, bytes.length])
      length += bytes.length
    },
    undefined,
    retention,
  )
  if (length > maxBytes) return false
  if (!chunks.length) return true
  return (
    4 + length + utf8.encode(JSON.stringify({value, chunks})).length <= maxBytes
  )
}

export function encodeGeometryReply(result: SharedResult, known: unknown) {
  if (
    !Array.isArray(known) ||
    known.length > maxCached ||
    known.some((id) => typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id))
  )
    throw new Error('Invalid geometry cache')
  const held = new Set(known)
  const chunks = new Map<string, Uint8Array>()
  let found = false
  const value = packGeometry(
    result,
    (id, bytes) => chunks.set(id, bytes),
    (id) => {
      found = true
      return held.has(id)
    },
  )
  if (!found) return
  const manifest = utf8.encode(
    JSON.stringify({
      value,
      chunks: Array.from(chunks, ([id, b]) => [id, b.byteLength]),
    }),
  )
  let length = 4 + manifest.length
  for (const bytes of chunks.values()) length += bytes.length
  if (length > maxBytes) throw new Error('Geometry response too large')
  const frame = new Uint8Array(length)
  new DataView(frame.buffer).setUint32(0, manifest.length)
  frame.set(manifest, 4)
  let cursor = 4 + manifest.length
  for (const bytes of chunks.values()) {
    frame.set(bytes, cursor)
    cursor += bytes.length
  }
  return frame
}

export function geometryCache() {
  const cache = new Map<string, VerifiedBlock>()
  const decoder = createGeometryDecoder()
  let total = 0
  let generation = 0
  function requestCache() {
    const current = generation
    // Pin exactly the advertised entries until this response is decoded.
    const pinned = new Map(cache)
    return {
      known: Array.from(pinned.keys()),
      decode(buffer: ArrayBuffer): SharedResult {
        if (current !== generation) throw new Error('Expired geometry response')
        const held = new Map(pinned)
        if (buffer.byteLength < 4 || buffer.byteLength > maxBytes)
          throw new Error('Invalid geometry response')
        const length = new DataView(buffer).getUint32(0)
        const {value, chunks} = JSON.parse(
          new TextDecoder('utf-8', {fatal: true}).decode(
            new Uint8Array(buffer, 4, length),
          ),
        )
        if (!Array.isArray(chunks)) throw new Error('Missing geometry manifest')
        let offset = 4 + length
        for (const [id, size] of chunks) {
          if (
            !Number.isSafeInteger(size) ||
            size <= 0 ||
            offset + size > buffer.byteLength ||
            held.has(id)
          )
            throw new Error('Invalid geometry block')
          const bytes = new Uint8Array(buffer, offset, size)
          held.set(id, verifyGeometryBlock(id, bytes))
          offset += size
        }
        if (offset !== buffer.byteLength)
          throw new Error('Unexpected geometry data')
        const used = new Set<string>()
        const result = decoder.decode(value, (id) => {
          used.add(id)
          const bytes = held.get(id)
          if (!bytes) throw new Error('Missing geometry block')
          return bytes
        })
        for (const id of used) {
          const bytes = held.get(id)!
          if (cache.delete(id)) total -= bytes.length
          cache.set(id, bytes)
          total += bytes.length
          while (total > maxBytes || cache.size > maxCached) {
            const key = cache.keys().next().value!
            total -= cache.get(key)!.length
            cache.delete(key)
          }
        }
        return result
      },
    }
  }
  return Object.assign(requestCache, {
    clear() {
      generation++
      cache.clear()
      decoder.clear()
      total = 0
    },
  })
}
