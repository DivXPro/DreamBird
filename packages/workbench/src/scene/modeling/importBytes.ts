import {geometryId} from './geometryId'
import type {Shape} from './document'
import {maxImportBytes} from './limits'

// The legacy solid-v1 encoding requires a string. This range needs no JSON escaping.
export function inlineBytes(bytes: Uint8Array) {
  if (!bytes.length || bytes.length > maxImportBytes)
    throw new RangeError('Invalid asset size')
  return 'raw:' + byteString(bytes, 256)
}

// Both ranges contain only single UTF-16 code units. Write little-endian
// explicitly and avoid spreading millions of numbers into JS call frames.
const decoder =
  typeof TextDecoder === 'undefined' ? undefined : new TextDecoder('utf-16le')
export function byteString(bytes: Uint8Array, base: 0 | 256) {
  // Embedded runtimes without Encoding API still support solid-v1.
  if (!decoder) {
    let result = ''
    for (let i = 0; i < bytes.length; i += 8192) {
      const chunk = bytes.subarray(i, i + 8192)
      result += String.fromCharCode(...Array.from(chunk, (byte) => byte + base))
    }
    return result
  }
  const encoded = new Uint8Array(bytes.length * 2)
  for (let i = 0; i < bytes.length; i++) {
    encoded[2 * i] = bytes[i]
    encoded[2 * i + 1] = base >>> 8
  }
  return decoder.decode(encoded)
}

type Asset = {format: 'obj' | 'glb' | 'stl'; data: string}

// Possession of the immutable asset object, never just a digest, authorizes
// reads. History retains the bytes only while it retains this asset.
const resources = new WeakMap<object, Uint8Array>()

export function bindImport(asset: Asset, upload: Uint8Array) {
  if (!upload.length || upload.length > maxImportBytes)
    throw new RangeError('Invalid asset size')
  const bytes = new Uint8Array(upload)
  if (asset.data !== 'sha256:' + geometryId(bytes))
    throw new RangeError('Invalid asset digest')
  resources.set(Object.freeze(asset), bytes)
  return asset
}

export function createImport(format: Asset['format'], upload: Uint8Array) {
  if (!upload.length || upload.length > maxImportBytes)
    throw new RangeError('Invalid asset size')
  const bytes = new Uint8Array(upload)
  const asset = Object.freeze({format, data: 'sha256:' + geometryId(bytes)})
  resources.set(asset, bytes)
  return asset
}

export function restoreImport(asset: Asset) {
  if (!asset.data.startsWith('raw:')) return asset
  const bytes = readAssetBytes(asset.data)
  const result = Object.freeze({...asset, data: 'sha256:' + geometryId(bytes)})
  resources.set(result, bytes)
  return result
}

export function importLength(asset: object) {
  return resources.get(asset)?.length
}

export function storedImport(asset: Asset) {
  const bytes = resources.get(asset)
  return bytes ? {...asset, data: inlineBytes(bytes)} : asset
}

export function readAssetBytes(input: string | Asset) {
  if (typeof input !== 'string') {
    const bytes = resources.get(input)
    if (bytes) return bytes.slice()
  }
  const data = typeof input === 'string' ? input : input.data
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
    if (resources.has(effect.asset)) {
      data = source
      if (retained?.has(data)) reuse.add(data)
      else if (!imports.has(data))
        imports.set(data, readAssetBytes(effect.asset))
    } else if (known && known.source === source && retained?.has(known.id)) {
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
