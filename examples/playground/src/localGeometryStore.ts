import {identifyBlock} from './textureAssets'
import type {AuthorityRecord} from '@dreamerbird/workbench/collaboration'
import {
  geometryIds,
  geometryId,
} from '../../../packages/workbench/src/scene/collaboration/geometryAssets'

import {
  exportProjectArchive,
  projectTextureIds,
  importProjectArchive,
  packAuthorityGeometry,
  restoreAuthorityGeometry,
} from '../../../packages/workbench/src/scene/collaboration/geometryArchive'

const legacy = 'dreambird.playground.local-edit-bus'
const key = legacy + '.id'
function done(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onabort = () =>
      reject(transaction.error ?? new Error('Stale local record'))
  })
}

export async function localGeometryStore(recoveryArchive?: Uint8Array) {
  let id = sessionStorage.getItem(key)
  if (!id) {
    id = crypto.randomUUID()
    sessionStorage.setItem(key, id)
  }
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('dreambird-local-edits', 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('records')
      request.result.createObjectStore('geometry')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  db.onversionchange = () => db.close()
  try {
    const stores = ['records', 'geometry']
    const read = db.transaction(stores)
    const loaded = done(read)
    const manifest = read.objectStore('records').get(id)
    const textures = new Map<string, Uint8Array>()
    const assets = new Map<string, Uint8Array>()
    manifest.onsuccess = () => {
      if (!manifest.result) return
      for (const hash of [
        ...geometryIds(manifest.result),
        ...(manifest.result.textureBlocks ?? []),
      ]) {
        const request = read.objectStore('geometry').get([id!, hash])
        request.onsuccess = () => assets.set(hash, request.result)
      }
    }
    await loaded
    const previous = sessionStorage.getItem(legacy)
    let repaired = false
    const recovered = new Map<string, Uint8Array>()
    if (manifest.result && recoveryArchive) {
      const backup = importProjectArchive(recoveryArchive, recovered)
      if (
        backup.scene !== manifest.result.scene ||
        backup.incarnation !== manifest.result.incarnation
      )
        throw new Error('Backup belongs to another project')
      packAuthorityGeometry(backup, (hash, bytes) => {
        if (!assets.has(hash)) return
        const stored = assets.get(hash)
        if (!(stored instanceof Uint8Array) || geometryId(stored) !== hash) {
          assets.set(hash, bytes)
          repaired = true
        }
      })
    }
    const {textureBlocks, ...current} = manifest.result ?? {}
    const restore: AuthorityRecord | undefined = manifest.result
      ? restoreAuthorityGeometry(current as AuthorityRecord, (hash) => {
          const bytes = assets.get(hash)
          if (!bytes) throw new Error('Missing local geometry block')
          return bytes
        })
      : previous
        ? restoreAuthorityGeometry(JSON.parse(previous), () => {
            throw new Error(
              'Invalid external reference in legacy local project',
            )
          })
        : undefined
    let existing = new Set(assets.keys())
    if (restore) {
      for (const hash of projectTextureIds(restore)) {
        let bytes = assets.get(hash)
        if (
          !(bytes instanceof Uint8Array) ||
          geometryId(bytes) !== hash.slice(-64)
        ) {
          bytes = recovered.get(hash)
          // Pre-migration Cache Storage is scoped to the current tab project.
          if (!bytes && !textureBlocks && typeof caches !== 'undefined') {
            const cache = await caches.open('dreambird-textures-' + id)
            const response = await cache.match('/' + hash)
            if (response) bytes = new Uint8Array(await response.arrayBuffer())
          }
          if (!bytes) throw new Error('Missing local texture block')
          repaired = true
        }
        if (identifyBlock(hash, bytes).id !== hash)
          throw new Error('Corrupt local texture')
        textures.set(hash, bytes)
      }
    }
    recovered.clear()
    // Keep the backup source in its stored form. Only an explicit export
    // needs to expand the full document and its retained history.
    let latest:
      | {packed: AuthorityRecord; chunks: Map<string, Uint8Array>}
      | undefined = manifest.result
      ? {packed: current as AuthorityRecord, chunks: assets}
      : undefined
    let closed = false
    let revision: number | undefined = manifest.result?.revision
    async function persistAsync(record: AuthorityRecord) {
      if (closed) throw new Error('Local storage closed')
      const chunks = new Map<string, Uint8Array>()
      const packed = structuredClone(
        packAuthorityGeometry(record, (hash, bytes) => chunks.set(hash, bytes)),
      )
      if (geometryIds(packed).some((hash) => !chunks.has(hash))) {
        throw new Error('Unresolved local geometry reference')
      }
      const textureBlocks = [...projectTextureIds(record)]
      for (const hash of textureBlocks) {
        const bytes = textures.get(hash)
        if (!bytes || identifyBlock(hash, bytes).id !== hash)
          throw new Error('Missing or corrupt local texture')
        chunks.set(hash, bytes)
      }
      const write = db.transaction(stores, 'readwrite')
      const saved = done(write)
      const records = write.objectStore('records')
      const geometry = write.objectStore('geometry')
      let nextId = id!
      const check = records.get(id!)
      check.onsuccess = () => {
        if (check.result?.revision !== revision) {
          // A duplicated tab inherited the same sessionStorage ID; fork on its first divergent save.
          nextId = crypto.randomUUID()
        }
        for (const [hash, bytes] of chunks) {
          const blockKey = [nextId, hash]
          if (nextId !== id || !existing.has(hash)) {
            geometry.put(bytes, blockKey)
            continue
          }
          const read = geometry.get(blockKey)
          read.onsuccess = () => {
            const stored = read.result
            if (
              !(stored instanceof Uint8Array) ||
              stored.length !== bytes.length ||
              !bytes.every((value, index) => stored[index] === value)
            )
              geometry.put(bytes, blockKey)
          }
        }
        for (const hash of existing)
          if (nextId === id && !chunks.has(hash))
            geometry.delete([nextId, hash])
        records.put({...packed, textureBlocks}, nextId)
      }
      await saved
      if (nextId !== id) {
        sessionStorage.setItem(key, nextId)
        id = nextId
      }
      // IndexedDB commits already running when a store closes can finish.
      // Never retain a new backup or resource index in the closed store.
      if (closed) return
      existing = new Set(chunks.keys())
      latest = {packed, chunks}
      revision = packed.revision
    }
    if (manifest.result && repaired && restore) await persistAsync(restore)
    if (previous && restore && !manifest.result) {
      await persistAsync(restore)
      sessionStorage.removeItem(legacy)
    }
    function backup() {
      if (!latest) throw new Error('Missing local project')
      const {packed, chunks} = latest
      const record = restoreAuthorityGeometry(
        packed,
        (hash) => chunks.get(hash)!,
      )
      return exportProjectArchive(record, (hash) => textures.get(hash)!)
    }
    return {
      restore,
      textures,
      backup,
      persistAsync,
      closeStorage() {
        closed = true
        db.close()
        textures.clear()
        existing.clear()
        latest = undefined
      },
    }
  } catch (error) {
    db.close()
    throw error
  }
}
