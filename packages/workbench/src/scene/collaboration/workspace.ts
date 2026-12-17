import {
  createGeometryStore,
  readSceneGeometry,
  type GeometrySession,
} from './geometry'
import {createSessionView, type SessionView} from './viewState'
import {
  createLocalAuthority,
  type Actor,
  type CommitRequest,
  type UndoRequest,
  type LocalAuthorityOptions,
  type LocalAuthority,
} from './transactions'

export interface SceneObserver<T = unknown> {
  readonly sessionId: string
  readonly actorId: string
  readonly view: Omit<SessionView, 'dispose'>
  readonly geometry: Omit<GeometrySession, 'dispose' | 'setPrecision'>
  snapshot(): {state: T; revision: number}
  subscribe(listener: (revision: number) => void): () => void
  close(): void
}
export interface LocalSceneSession<T, Op> extends SceneObserver<T> {
  commit(
    request: Omit<CommitRequest<Op>, 'sessionId'>,
  ): ReturnType<LocalAuthority<T, Op>['commit']>
  undo(
    request: Omit<UndoRequest, 'sessionId'>,
  ): ReturnType<LocalAuthority<T, Op>['undo']>
  receipt(commitId: string): ReturnType<LocalAuthority<T, Op>['receipt']>
}
export type SceneWorkspaceOptions<T, Op> = Omit<
  LocalAuthorityOptions<T, Op>,
  'authorize'
> & {
  /** Rechecked by the host for each request, including receipt lookups. */
  isActive?: (actor: Readonly<Actor>, sessionId: string) => boolean
}
export interface SceneWorkspace<T, Op> {
  openSession(actor: Actor): LocalSceneSession<T, Op>
  openObserver(actorId: string): SceneObserver<T>
  snapshot(): {state: T; revision: number}
  history(): ReturnType<LocalAuthority<T, Op>['history']>
  clearCache(): void
  dispose(): void
}

let nextId = 0
function sessionId() {
  return globalThis.crypto?.randomUUID?.() ?? 'local-' + ++nextId
}

// Only the owner of a workspace can grant capabilities. Observers never get a
// project, a studio handle, the global agent facade or a second writer.
function sessions<T>(
  snapshot: () => {state: T; revision: number},
  isActive?: SceneWorkspaceOptions<T, unknown>['isActive'],
) {
  const members = new Map<
    string,
    {
      actor: Readonly<Actor>
      close: () => void
      listeners: Set<(revision: number) => void>
    }
  >()
  const geometry = createGeometryStore(readSceneGeometry(snapshot().state))
  let disposed = false
  const authorize = (id: string) => {
    const actor = members.get(id)?.actor
    return actor && (isActive?.(actor, id) ?? true) ? actor : undefined
  }
  function open(identity: Actor): SceneObserver<T> {
    if (disposed) throw new Error('Scene workspace closed')
    const {actorId, delegatorId} = identity
    if (
      typeof actorId !== 'string' ||
      !actorId.trim() ||
      (delegatorId !== undefined &&
        (typeof delegatorId !== 'string' || !delegatorId.trim()))
    )
      throw new TypeError('Invalid scene actor')
    const actor = Object.freeze({...identity})
    const id = sessionId()
    if (isActive && !isActive(actor, id))
      throw new Error('Scene session denied')
    const state = createSessionView()
    const handle = geometry.openSession(id, state.getSnapshot().precision)
    let precision = state.getSnapshot().precision
    state.subscribe((next) => {
      if (precision !== next.precision) {
        precision = next.precision
        handle.setPrecision(precision)
      }
    })
    const listeners = new Set<(revision: number) => void>()
    const check = () => {
      if (!authorize(id)) throw new Error('Scene session closed')
    }
    function close() {
      if (!members.delete(id)) return
      listeners.clear()
      state.dispose()
      handle.dispose()
    }
    members.set(id, {actor, close, listeners})
    return Object.freeze({
      sessionId: id,
      actorId,
      close,
      view: Object.freeze({
        getSnapshot: state.getSnapshot,
        update: state.update,
        subscribe: state.subscribe,
      }),
      geometry: Object.freeze({
        resolve: (...args: Parameters<GeometrySession['resolve']>) => {
          check()
          return handle.resolve(...args)
        },
        pick: (...args: Parameters<GeometrySession['pick']>) => {
          check()
          return handle.pick(...args)
        },
        evaluate: (...args: Parameters<GeometrySession['evaluate']>) => {
          check()
          return handle.evaluate(...args)
        },
      }),
      snapshot() {
        check()
        return snapshot()
      },
      subscribe(listener: (revision: number) => void) {
        check()
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      },
    })
  }
  return {
    open,
    authorize,
    publish(state: T, revision: number) {
      if (disposed) return
      geometry.update(readSceneGeometry(state))
      for (const [id, {listeners}] of [...members]) {
        for (const notify of [...listeners]) {
          if (!listeners.has(notify)) continue
          // A failed subscriber cannot roll back a confirmed commit or
          // prevent other sessions from seeing its revision.
          try {
            if (authorize(id)) notify(revision)
          } catch (error) {
            console.error('Scene observer failed', error)
          }
        }
      }
    },
    clearCache: () => geometry.clearCache(),
    dispose() {
      if (disposed) return
      disposed = true
      for (const member of members.values()) member.close()
      geometry.dispose()
    },
  }
}

/** Trusted, in-process host. Local revisions have no relationship to HTTP ETags. */
export function createSceneWorkspace<T, Op>(
  options: SceneWorkspaceOptions<T, Op>,
): SceneWorkspace<T, Op> {
  const authority: LocalAuthority<T, Op> = createLocalAuthority<T, Op>({
    initial: options.initial,
    apply: options.apply,
    persist: options.persist,
    authorize: (id) => hub.authorize(id),
    onCommit(entry) {
      hub.publish(entry.after, entry.receipt.revision)
      options.onCommit?.(entry)
    },
  })
  const hub = sessions<T>(() => authority.snapshot(), options.isActive)
  return {
    snapshot: () => authority.snapshot(),
    history: () => authority.history(),
    openObserver: (actorId) => hub.open({actorId, readOnly: true}),
    openSession(actor) {
      const local = hub.open(actor)
      const {sessionId} = local
      return {
        ...local,
        commit: (request) => authority.commit({...request, sessionId}),
        undo: (request) => authority.undo({...request, sessionId}),
        receipt: (commitId) => authority.receipt(sessionId, commitId),
      }
    },
    clearCache: hub.clearCache,
    dispose: hub.dispose,
  }
}

/** Mirrors only committed Workbench state. No save callback or global UI state is replaced. */
export function createWorkbenchObservers(
  read: () => unknown,
  subscribe: (listener: () => void) => () => void,
) {
  let disposed = false
  let revision = 0
  function connect() {
    // Commits while there were no observers were intentionally not watched.
    // Fence the last observation even if reopening finds identical content.
    revision++
    let state = structuredClone(read())
    const hub = sessions(() => ({state: structuredClone(state), revision}))
    const stop = subscribe(() => {
      if (disposed || active?.hub !== hub) return
      state = structuredClone(read())
      hub.publish(state, ++revision)
    })
    return {
      hub,
      stop: () => {
        state = undefined
        stop()
      },
      count: 0,
    }
  }
  let active: ReturnType<typeof connect> | undefined
  function disconnect() {
    const current = active
    active = undefined
    if (current) {
      try {
        current.stop()
      } finally {
        current.hub.dispose()
      }
    }
  }
  return {
    openObserver(actorId: string): SceneObserver {
      if (disposed) throw new Error('Scene workspace closed')
      const link = (active ??= connect())
      let member: SceneObserver
      try {
        member = link.hub.open({actorId, readOnly: true})
      } catch (error) {
        if (!link.count) disconnect()
        throw error
      }
      link.count++
      let closed = false
      return Object.freeze({
        ...member,
        close() {
          if (closed || link !== active) return
          closed = true
          member.close()
          link.count--
          if (!link.count) disconnect()
        },
      })
    },
    dispose() {
      disposed = true
      disconnect()
    },
  }
}
