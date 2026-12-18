import type {AuthorityRecord} from '@dreamerbird/workbench/collaboration'
import {
  geometryIds,
  packGeometry,
  unpackGeometry,
} from '../../../packages/workbench/src/scene/collaboration/geometryAssets'

const legacy = 'dreambird.playground.local-edit-bus'
const key = legacy + '.id'
function done(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onabort = () =>
      reject(transaction.error ?? new Error('Stale local record'))
  })
}

export async function localGeometryStore() {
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
  const stores = ['records', 'geometry']
  const read = db.transaction(stores)
  const loaded = done(read)
  const manifest = read.objectStore('records').get(id)
  const assets = new Map<string, Uint8Array>()
  manifest.onsuccess = () => {
    if (!manifest.result) return
    for (const hash of geometryIds(manifest.result)) {
      const request = read.objectStore('geometry').get([id!, hash])
      request.onsuccess = () => assets.set(hash, request.result)
    }
  }
  await loaded
  const previous = sessionStorage.getItem(legacy)
  const restore: AuthorityRecord | undefined = manifest.result
    ? unpackGeometry(manifest.result, (hash) => {
        const bytes = assets.get(hash)
        if (!bytes) throw new Error('Missing local geometry block')
        return bytes
      })
    : previous
      ? JSON.parse(previous)
      : undefined
  let existing = new Set(assets.keys())
  assets.clear()
  let revision: number | undefined = manifest.result?.revision
  async function persistAsync(record: AuthorityRecord) {
    const chunks = new Map<string, Uint8Array>()
    const packed = packGeometry(record, (hash, bytes) =>
      chunks.set(hash, bytes),
    )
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
        if (nextId === id && !chunks.has(hash)) geometry.delete([nextId, hash])
      records.put(packed, nextId)
    }
    await saved
    if (nextId !== id) {
      sessionStorage.setItem(key, nextId)
      id = nextId
    }
    existing = new Set(chunks.keys())
    revision = record.revision
  }
  if (previous && restore && !manifest.result) {
    await persistAsync(restore)
    sessionStorage.removeItem(legacy)
  }
  return {restore, persistAsync}
}
