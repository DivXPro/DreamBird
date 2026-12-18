import {
  SceneCommitRejectedError,
  SceneRevisionConflictError,
  type SceneCommit,
  type SceneSyncAdapter,
  type SceneSyncSnapshot,
} from '@dreamerbird/workbench/scene-sync'
import {
  fitsExpandedScene,
  geometryIds,
  packGeometry,
  unpackGeometry,
} from '../../../packages/workbench/src/scene/collaboration/geometryAssets'

type SaveStatus = 'saving' | 'saved' | 'error'

export interface PlaygroundStore extends SceneSyncAdapter {
  /** Replace the current project after confirmation. Undefined starts a blank scene. */
  replace(content: unknown): Promise<void>
  getStatus(): SaveStatus
  onStatus(listener: () => void): () => void
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isTrack(value: unknown) {
  if (!isRecord(value) || value.type !== 'BasicKeyframedTrack') return false
  const {keyframes} = value
  return (
    isRecord(keyframes) &&
    isRecord(keyframes.allIds) &&
    isRecord(keyframes.byId) &&
    Object.entries(keyframes.byId).every(
      ([id, frame]) =>
        isRecord(frame) &&
        frame.id === id &&
        Number.isFinite(frame.position) &&
        Array.isArray(frame.handles) &&
        frame.handles.length === 4 &&
        frame.handles.every(Number.isFinite),
    )
  )
}

function isSheet(value: unknown) {
  if (!isRecord(value)) return false
  const {staticOverrides, sequence} = value
  return (
    isRecord(staticOverrides) &&
    isRecord(staticOverrides.byObject) &&
    Object.values(staticOverrides.byObject).every(isRecord) &&
    (sequence === undefined ||
      (isRecord(sequence) &&
        sequence.type === 'PositionalSequence' &&
        (sequence.length === undefined || Number.isFinite(sequence.length)) &&
        (sequence.subUnitsPerUnit === undefined ||
          Number.isFinite(sequence.subUnitsPerUnit)) &&
        isRecord(sequence.tracksByObject) &&
        Object.values(sequence.tracksByObject).every(
          (tracks) =>
            isRecord(tracks) &&
            isRecord(tracks.trackData) &&
            Object.values(tracks.trackData).every(isTrack) &&
            isRecord(tracks.trackIdByPropPath),
        )))
  )
}

// The downloaded document is the native DreamBird save file. The local revision
// and browser-specific asset store aren't part of the project format.
function validateProject(value: unknown) {
  if (
    !isRecord(value) ||
    value.definitionVersion !== '0.4.0' ||
    !Array.isArray(value.revisionHistory) ||
    !value.revisionHistory.every((revision) => typeof revision === 'string') ||
    !isRecord(value.sheetsById) ||
    !Object.values(value.sheetsById).every(isSheet)
  ) {
    throw new Error('Invalid DreamBird project')
  }
}

export function parsePlaygroundProject(text: string): unknown {
  const content: unknown = JSON.parse(text)
  validateProject(content)
  return content
}

export function serializePlaygroundProject(content: unknown): string {
  validateProject(content)
  return JSON.stringify(content, null, 2)
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('theatre-studio-playground', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('scene')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
}

function newRevision() {
  return crypto.getRandomValues(new Uint32Array(4)).join('-')
}

function read<T>(store: IDBObjectStore, key: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const request = store.get(key)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function readContent(store: IDBObjectStore) {
  const content = await read<unknown>(store, 'content')
  const ids = geometryIds(content)
  if (ids.length === 0) return content

  const assets = new Map<string, Uint8Array>()
  await Promise.all(
    ids.map(async (id) => {
      const bytes = await read<Uint8Array>(store, `geometry:${id}`)
      if (!bytes) throw new Error('缺少几何资产')
      assets.set(id, bytes)
    }),
  )
  return unpackGeometry(content, (id) => assets.get(id)!)
}

function packContent(content: unknown) {
  const assets = new Map<string, Uint8Array>()
  try {
    if (content !== undefined && !fitsExpandedScene(content)) {
      throw new SceneCommitRejectedError('项目超过场景存储上限')
    }
    const packed = packGeometry(content, (id, bytes) => assets.set(id, bytes))
    const referenced = new Set(geometryIds(packed))
    if (
      referenced.size !== assets.size ||
      [...referenced].some((id) => !assets.has(id))
    ) {
      throw new SceneCommitRejectedError('缺少几何资产')
    }
    return {packed, referenced, assets}
  } catch (error) {
    if (error instanceof SceneCommitRejectedError) throw error
    throw new SceneCommitRejectedError('项目无法编码')
  }
}

// Read the revision and conditionally write in one transaction across tabs.
// Keep the revision separate to avoid cloning the previous scene on each edit.
async function readOrCommit(
  seed: () => unknown,
  change?: SceneCommit,
): Promise<SceneSyncSnapshot> {
  const database = await openDatabase()
  try {
    const transaction = database.transaction('scene', 'readwrite')
    const store = transaction.objectStore('scene')
    const complete = new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve()
      transaction.onabort = () => reject(transaction.error)
    })
    try {
      const revision = await read<string>(store, 'revision')
      if (!change && revision !== undefined) {
        const content = await readContent(store)
        await complete
        return {revision, content}
      }
      if (change && change.baseRevision !== (revision ?? null)) {
        throw new SceneRevisionConflictError(revision)
      }

      const previousAssets = new Set(await read<string[]>(store, 'geometry'))
      const content = change ? change.content : seed()
      const {packed, referenced, assets} = packContent(content)
      await Promise.all(
        [...assets].map(async ([id, bytes]) => {
          const key = `geometry:${id}`
          const previous = previousAssets.has(id)
            ? await read<Uint8Array>(store, key)
            : undefined
          if (
            previous instanceof Uint8Array &&
            previous.length === bytes.length &&
            previous.every((byte, index) => byte === bytes[index])
          )
            return
          store.put(bytes, key)
        }),
      )
      for (const id of previousAssets) {
        if (!referenced.has(id)) store.delete(`geometry:${id}`)
      }

      const nextRevision = change?.commitId ?? newRevision()
      store.put([...referenced], 'geometry')
      store.put(packed, 'content')
      store.put(nextRevision, 'revision')
      await complete
      return {revision: nextRevision, content}
    } catch (error) {
      try {
        transaction.abort()
      } catch {}
      await complete.catch(() => {})
      if (error instanceof DOMException && error.name === 'DataCloneError') {
        throw new SceneCommitRejectedError('项目无法保存')
      }
      throw error
    }
  } finally {
    database.close()
  }
}

export function createPlaygroundStore(seed: () => unknown): PlaygroundStore {
  let revision: string | null = null
  let status: SaveStatus = 'saved'
  const listeners = new Set<() => void>()
  function setStatus(next: SaveStatus) {
    status = next
    listeners.forEach((listener) => listener())
  }

  async function sync(change?: SceneCommit) {
    setStatus('saving')
    try {
      const snapshot = await readOrCommit(seed, change)
      revision = snapshot.revision
      setStatus('saved')
      return snapshot
    } catch (error) {
      setStatus('error')
      throw error
    }
  }

  return {
    load: () => sync(),
    commit: async (change) => ({revision: (await sync(change)).revision}),
    async replace(content) {
      if (content !== undefined) validateProject(content)
      await sync({baseRevision: revision, content, commitId: newRevision()})
    },
    getStatus: () => status,
    onStatus(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
