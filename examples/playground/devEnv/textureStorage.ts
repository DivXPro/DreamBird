import {
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  unlinkSync,
} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {identifyTexture, isTextureKey} from '../src/textureAssets'

export function textureStorage(directory?: string) {
  const memory = new Map<string, Uint8Array>()
  const ids = new Set<string>()
  if (directory) {
    mkdirSync(directory, {recursive: true})
    for (const id of readdirSync(directory)) if (isTextureKey(id)) ids.add(id)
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
      if (identifyTexture(bytes).id !== id)
        throw new Error('Texture digest mismatch')
      if (directory) {
        const tmp = join(directory, randomUUID())
        writeFileSync(tmp, bytes, {flag: 'wx', mode: 0o600, flush: true})
        renameSync(tmp, join(directory, id))
      } else memory.set(id, new Uint8Array(bytes))
      ids.add(id)
    },
    read(id: string) {
      if (!ids.has(id) || !isTextureKey(id)) throw new Error('Unknown texture')
      const bytes = directory
        ? new Uint8Array(readFileSync(join(directory, id)))
        : memory.get(id)!.slice()
      const info = identifyTexture(bytes)
      if (info.id !== id) throw new Error('Texture digest mismatch')
      return {bytes, type: info.type}
    },
  }
}
