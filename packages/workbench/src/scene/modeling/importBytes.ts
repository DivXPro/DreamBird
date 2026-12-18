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

export function separateImports(shape: Shape) {
  const imports = new Map<string, Uint8Array>()
  if (!shape.effects?.some((e) => e.kind === 'recipe' && e.asset))
    return {shape, imports}
  const effects = shape.effects.map((effect) => {
    if (effect.kind !== 'recipe' || !effect.asset) return effect
    const bytes = readAssetBytes(effect.asset.data)
    const data = 'sha256:' + geometryId(bytes)
    imports.set(data, bytes)
    return {...effect, asset: {format: effect.asset.format, data}}
  })
  return {shape: {...shape, effects}, imports}
}
