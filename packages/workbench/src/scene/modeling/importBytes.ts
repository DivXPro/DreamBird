import {geometryId} from './geometryId'
import type {Shape} from './document'
import {maxImportBytes} from './limits'

// The legacy in-memory solid-v1 API requires a string. This range needs no JSON escaping.
export function inlineBytes(bytes: Uint8Array) {
  if (!bytes.length || bytes.length > maxImportBytes)
    throw new RangeError('Invalid asset size')
  let data = 'raw:'
  const codes = new Uint16Array(8192)
  for (let i = 0; i < bytes.length; i += codes.length) {
    const count = Math.min(codes.length, bytes.length - i)
    for (let j = 0; j < count; j++) codes[j] = 256 + bytes[i + j]
    data += String.fromCharCode(...codes.subarray(0, count))
  }
  return data
}

export function readAssetBytes(data: string) {
  if (!data.startsWith('raw:'))
    return Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
  if (!validRawAsset(data)) throw new RangeError('Invalid asset bytes')
  const bytes = new Uint8Array(data.length - 4)
  for (let i = 0; i < bytes.length; i++) bytes[i] = data.charCodeAt(i + 4) - 256
  return bytes
}

export function validRawAsset(data: string) {
  return (
    data.length <= maxImportBytes + 4 && /^raw:[\u0100-\u01ff]+$/.test(data)
  )
}

export type ImportCache = WeakMap<object, {source: string; id: string}>

export function separateImports(
  shape: Shape,
  retained?: ReadonlySet<string>,
  cache?: ImportCache,
) {
  const reuse = new Set<string>()
  const imports = new Map<string, Uint8Array>()
  if (!shape.effects?.some((e) => e.kind === 'recipe' && e.asset))
    return {shape, imports, reuse: [] as string[]}
  const effects = shape.effects.map((effect) => {
    if (effect.kind !== 'recipe' || !effect.asset) return effect
    const source = effect.asset.data
    const known = cache?.get(effect.asset)
    let data: string
    // Asset objects can be edited in place. An ID alone is insufficient
    // unless the current worker has also acknowledged the exact bytes.
    if (known && known.source === source && retained?.has(known.id)) {
      data = known.id
      reuse.add(data)
    } else {
      const bytes = readAssetBytes(source)
      data = 'sha256:' + geometryId(bytes)
      cache?.set(effect.asset, {source, id: data})
      if (retained?.has(data)) reuse.add(data)
      else imports.set(data, bytes)
    }
    return {...effect, asset: {format: effect.asset.format, data}}
  })
  return {shape: {...shape, effects}, imports, reuse: [...reuse]}
}
