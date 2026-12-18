// ABI 25. See modeling-wasm/src/binary.rs. DataView makes byte order explicit
// and permits unaligned words after variable-length UTF-8 keys.
const magic = 0x31544244 // DBT1
const limit = 16 * 1024 * 1024
function invalid(): never {
  throw new Error('Invalid binary topology frame')
}
export function encodeTopology(input: unknown) {
  const utf8 = new TextEncoder()
  let buffer = new Uint8Array(1024)
  let view = new DataView(buffer.buffer)
  let end = 0
  const keys = new Map<string, Uint8Array>()
  function reserve(n: number) {
    const start = end
    end += n
    if (end > limit) invalid()
    if (end > view.byteLength) {
      const next = new Uint8Array(Math.max(end, view.byteLength * 2))
      next.set(buffer)
      buffer = next
      view = new DataView(next.buffer)
    }
    return start
  }
  function byte(n: number) {
    const offset = reserve(1)
    view.setUint8(offset, n)
  }
  function word(n: number) {
    const offset = reserve(4)
    view.setUint32(offset, n, true)
  }
  function string(s: string, key = false) {
    if (s.length > limit) invalid()
    let bytes = key ? keys.get(s) : undefined
    if (!bytes) {
      // TextEncoder silently replaces lone surrogates, which would change IDs.
      if (/[\uD800-\uDFFF]/u.test(s)) invalid()
      bytes = utf8.encode(s)
      if (key) keys.set(s, bytes)
    }
    word(bytes.length)
    const offset = reserve(bytes.length)
    buffer.set(bytes, offset)
  }
  function write(x: unknown, depth: number) {
    if (depth > 32) invalid()
    if (x === null) return byte(0)
    if (typeof x === 'boolean') return byte(x ? 2 : 1)
    if (typeof x === 'number') {
      if (!Number.isFinite(x)) invalid()
      if (x === x >>> 0) {
        byte(3)
        return word(x)
      }
      byte(4)
      const offset = reserve(8)
      return view.setFloat64(offset, x, true)
    }
    if (typeof x === 'string') {
      byte(5)
      return string(x)
    }
    if (Array.isArray(x)) {
      byte(6)
      word(x.length)
      for (const item of x) write(item, depth + 1)
      return
    }
    if (typeof x !== 'object') invalid()
    byte(7)
    const count = reserve(4)
    let n = 0
    for (const k of Object.keys(x)) {
      const value = (x as Record<string, unknown>)[k]
      if (value === undefined) continue
      string(k, true)
      write(value, depth + 1)
      n++
    }
    view.setUint32(count, n, true)
  }
  word(magic)
  write(input, 0)
  return new Uint8Array(view.buffer, 0, end)
}

export function decodeTopology(bytes: Uint8Array): unknown {
  const decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true})
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let pos = 0
  function take(n: number) {
    const start = pos
    pos += n
    if (pos > bytes.length) invalid()
    return start
  }
  function word() {
    return view.getUint32(take(4), true)
  }
  function string() {
    const n = word()
    const offset = take(n)
    return decoder.decode(bytes.subarray(offset, pos))
  }
  // Mesh records repeat short keys tens of thousands of times. Keep a
  // bounded per-frame cache and compare the complete UTF-8 bytes on hits.
  const keys: (string | undefined)[] = []
  const offsets: number[] = []
  function key() {
    const n = word()
    const offset = take(n)
    if (n === 0 || n > 32) return decoder.decode(bytes.subarray(offset, pos))
    const slot = (n << 3) | (bytes[offset] & 7)
    const cached = keys[slot]
    if (cached !== undefined) {
      const previous = offsets[slot]
      let i = 0
      while (i < n && bytes[offset + i] === bytes[previous + i]) i++
      if (i === n) return cached
    }
    offsets[slot] = offset
    return (keys[slot] = decoder.decode(bytes.subarray(offset, pos)))
  }
  function read(depth: number): unknown {
    if (depth > 32) invalid()
    switch (bytes[take(1)]) {
      case 0:
        return null
      case 1:
        return false
      case 2:
        return true
      case 3:
        return word()
      case 4: {
        const n = view.getFloat64(take(8), true)
        if (!Number.isFinite(n)) invalid()
        return n
      }
      case 5:
        return string()
      case 6: {
        const n = word()
        if (n > bytes.length - pos) invalid()
        const result: unknown[] = []
        for (let i = 0; i < n; i++) result.push(read(depth + 1))
        return result
      }
      case 7: {
        const n = word()
        const result: Record<string, unknown> = {}
        for (let i = 0; i < n; i++) {
          const k = key()
          if (
            k === '__proto__' ||
            Object.prototype.hasOwnProperty.call(result, k)
          )
            invalid()
          result[k] = read(depth + 1)
        }
        return result
      }
      default:
        invalid()
    }
  }
  if (word() !== magic) invalid()
  const result = read(0)
  if (pos !== bytes.length) invalid()
  return result
}
