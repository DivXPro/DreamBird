import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  unlinkSync,
} from 'node:fs'
import {join} from 'node:path'
import {replace} from './authorityStorage'
import {identifyBlock, isTextureKey, isFileKey} from '../src/textureAssets'

export function textureStorage(directory?: string) {
  const memory = new Map<string, Uint8Array>()
  const ids = new Set<string>()
  if (directory) {
    mkdirSync(directory, {recursive: true, mode: 0o700})
    for (const id of readdirSync(directory))
      if (isTextureKey(id) || isFileKey(id)) ids.add(id)
  }
  return {
    ids,
    // Only at startup under exclusive ownership, before accepting uploads
    // or leases. Unbound registrations otherwise survive normal restarts.
    collect(live: ReadonlySet<string>) {
      for (const id of ids) {
        if (live.has(id)) continue
        if (directory) unlinkSync(join(directory, id))
        else memory.delete(id)
        ids.delete(id)
      }
    },
    register(id: string, bytes: Uint8Array) {
      if (identifyBlock(id, bytes).id !== id)
        throw new Error('Texture digest mismatch')
      if (directory) {
        const path = join(directory, id)
        if (ids.has(id) && existsSync(path) && readFileSync(path).equals(bytes))
          return
        replace(path, bytes)
      } else memory.set(id, new Uint8Array(bytes))
      ids.add(id)
    },
    read(id: string) {
      if (!ids.has(id) || (!isTextureKey(id) && !isFileKey(id)))
        throw new Error('Unknown texture')
      const bytes = directory
        ? new Uint8Array(readFileSync(join(directory, id)))
        : memory.get(id)!.slice()
      const info = identifyBlock(id, bytes)
      if (info.id !== id) throw new Error('Texture digest mismatch')
      return {bytes, type: info.type}
    },
  }
}
