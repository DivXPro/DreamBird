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
    raw(id: string) {
      if (!ids.has(id) || (!isTextureKey(id) && !isFileKey(id))) return
      if (!directory) return memory.get(id)?.slice()
      const path = join(directory, id)
      return existsSync(path) ? new Uint8Array(readFileSync(path)) : undefined
    },
    withRepairs(repairs: Map<string, Uint8Array>, persist: () => void) {
      const previous = new Map<string, Uint8Array | undefined>()
      try {
        for (const [id, bytes] of repairs) {
          const before = this.raw(id)
          this.register(id, bytes)
          previous.set(id, before)
        }
        persist()
      } catch (error) {
        for (const [id, bytes] of previous) {
          try {
            if (bytes) {
              if (directory) replace(join(directory, id), bytes)
              else memory.set(id, bytes)
            } else {
              if (directory) unlinkSync(join(directory, id))
              else memory.delete(id)
              ids.delete(id)
            }
          } catch (failure) {
            console.warn('Asset repair rollback failed', failure)
          }
        }
        throw error
      }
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
