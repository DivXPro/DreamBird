import {
  createGeometryIndex,
  type GeometryInput,
  type GeometryScene,
} from './geometryInputs'
export {readSceneGeometry, GeometryReferenceError} from './geometryInputs'
export type {
  GeometryInput,
  GeometryScene,
  GeometryResource,
  GeometryReference,
} from './geometryInputs'

type Precision = number | string
export interface DerivedGeometry {
  /** The derived face index is meaningful only on this handle. */
  readonly controlFaces?: readonly (readonly (string | number)[])[]
  dispose(): void
}
type Build = (
  input: GeometryInput,
  precision: Precision,
) => Promise<DerivedGeometry>
export interface GeometrySession {
  resolve(placementId: string): GeometryInput
  evaluate(
    placementId: string,
    kernelVersion: string,
    build: Build,
  ): Promise<DerivedGeometry | undefined>
  pick(
    placementId: string,
    handle: DerivedGeometry,
    face: number,
  ): string | number | undefined
  setPrecision(precision: Precision): void
  dispose(): void
}

type Entry = {
  key: string
  version: number
  users: number
  result: Promise<DerivedGeometry>
  handle?: DerivedGeometry
}

function releaseHandle(handle: DerivedGeometry) {
  try {
    handle.dispose()
  } catch (error) {
    // A renderer failure cannot block delivery of the next committed scene.
    console.error('Failed to release derived geometry', error)
  }
}

/** Each session borrows at most one handle per placement. The last release
 * retires the entry immediately, even if its worker is still computing. */
export function createGeometryStore(initial: GeometryScene) {
  const index = createGeometryIndex()
  index.update(initial)
  const cache = new Map<string, Entry>()
  const sessions = new Map<
    string,
    {invalidate(all: boolean): void; dispose(): void}
  >()
  let disposed = false
  function active() {
    if (disposed) throw new Error('Geometry store is closed')
  }
  function openSession(
    sessionId: string,
    precision: Precision,
  ): GeometrySession {
    active()
    if (sessions.has(sessionId)) throw new Error('Duplicate geometry session')
    const leases = new Map<string, {entry: Entry}>()
    function release(id: string) {
      const lease = leases.get(id)
      if (!lease) return
      leases.delete(id)
      const {entry} = lease
      if (--entry.users === 0) {
        cache.delete(entry.key)
        if (entry.handle) releaseHandle(entry.handle)
      }
    }
    function invalidate(all: boolean) {
      for (const [id, lease] of leases) {
        if (all || index.find(id)?.version !== lease.entry.version) release(id)
      }
    }
    function dispose() {
      if (sessions.get(sessionId)?.dispose !== dispose) return
      sessions.delete(sessionId)
      invalidate(true)
    }
    function check() {
      if (sessions.get(sessionId)?.dispose !== dispose)
        throw new Error('Geometry session is closed')
    }
    sessions.set(sessionId, {invalidate, dispose})
    return {
      resolve(id) {
        check()
        return index.resolve(id)
      },
      async evaluate(id, kernelVersion, build) {
        check()
        const input = index.resolve(id)
        const key = JSON.stringify([
          input.resourceId,
          input.version,
          precision,
          kernelVersion,
        ])
        let lease = leases.get(id)
        if (lease?.entry.key !== key) {
          release(id)
          let entry = cache.get(key)
          if (!entry) {
            const requested = precision
            // Publish the lease before invoking user code; it can synchronously
            // close the session or clear the cache.
            const result = Promise.resolve().then(() => build(input, requested))
            const created: Entry = {
              key,
              version: input.version,
              users: 0,
              result,
            }
            cache.set(key, created)
            result.then(
              (handle) => {
                if (created.users === 0) releaseHandle(handle)
                else created.handle = handle
              },
              () => {},
            )
            entry = created
          }
          entry.users++
          lease = {entry}
          leases.set(id, lease)
        }
        try {
          const handle = await lease.entry.result
          if (leases.get(id) === lease) return handle
        } catch (error) {
          if (leases.get(id) === lease) {
            release(id)
            throw error
          }
        }
      },
      pick(id, handle, face) {
        if (leases.get(id)?.entry.handle !== handle) return
        const candidates = handle.controlFaces?.[face]
        if (candidates?.length === 1) return candidates[0]
      },
      setPrecision(next) {
        check()
        if (precision !== next) {
          precision = next
          invalidate(true)
        }
      },
      dispose,
    }
  }

  function clearCache() {
    for (const session of sessions.values()) session.invalidate(true)
  }
  return {
    openSession,
    update(scene: GeometryScene) {
      active()
      index.update(scene)
      for (const session of sessions.values()) session.invalidate(false)
    },
    clearCache,
    dispose() {
      disposed = true
      for (const session of sessions.values()) session.dispose()
      index.update({placements: [], resources: []})
    },
  }
}
