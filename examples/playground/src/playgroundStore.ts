import {
  SceneRevisionConflictError,
  type SceneCommit,
  type SceneSyncAdapter,
  type SceneSyncSnapshot,
} from '@dreamerbird/workbench/scene-sync'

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

// Read the revision and conditionally write in one transaction across tabs.
// Keep the revision separate to avoid cloning the previous scene on each edit.
async function readOrCommit(
  seed: () => unknown,
  change?: SceneCommit,
): Promise<SceneSyncSnapshot> {
  const database = await openDatabase()
  try {
    return await new Promise<SceneSyncSnapshot>((resolve, reject) => {
      const transaction = database.transaction('scene', 'readwrite')
      const store = transaction.objectStore('scene')
      let result: SceneSyncSnapshot
      transaction.oncomplete = () => resolve(result)
      transaction.onabort = () => reject(transaction.error)
      const request = store.get('revision')
      request.onsuccess = () => {
        const revision: string | undefined = request.result
        if (!change && revision !== undefined) {
          const read = store.get('content')
          read.onsuccess = () => {
            result = {revision, content: read.result}
          }
          return
        }
        try {
          if (change && change.baseRevision !== (revision ?? null)) {
            throw new SceneRevisionConflictError(revision)
          }
          result = change
            ? {revision: change.commitId, content: change.content}
            : {revision: newRevision(), content: seed()}
          // Retain a revision even when the content is intentionally blank.
          store.put(result.content, 'content')
          store.put(result.revision, 'revision')
        } catch (error) {
          transaction.abort()
          reject(error)
        }
      }
    })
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
