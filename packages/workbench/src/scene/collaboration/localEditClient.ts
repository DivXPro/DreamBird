import {createLocalEditBus} from './editBus'
import type {LocalEditAuthorityOptions} from './authority'
import type {SharedClient, SharedView} from './client'
import {sharedRuntimeCapabilities} from './domain'
import type {SharedResult} from './shared'

export function createLocalEditClient(
  options: LocalEditAuthorityOptions,
): SharedClient {
  const bus = createLocalEditBus(options)
  const snapshot = bus.snapshot()
  const listeners = new Set<(view: SharedView) => unknown>()
  const disabled = {
    ok: false,
    code: 'DISABLED',
    message: 'Session closed',
  } as const
  let closed = false
  let view: SharedView = {
    online: true,
    snapshot,
    status: {
      revision: snapshot.revision,
      incarnation: snapshot.incarnation,
      canEdit: true,
      access: {
        ...sharedRuntimeCapabilities(),
        textures: !!options.domainContext?.textures,
      },
      peers: [],
      leases: [],
    },
  }
  function publish(next: SharedView) {
    view = next
    for (const listener of listeners) {
      try {
        listener(next)
      } catch (error) {
        console.error(error)
      }
    }
  }
  async function run(
    action: () => Promise<SharedResult>,
  ): Promise<SharedResult> {
    if (closed) return disabled
    const result = await action()
    if (closed) return result
    if (!result.ok) publish({...view, error: result})
    else if (result.receipt) {
      const current = result.snapshot
        ? structuredClone(result.snapshot)
        : bus.snapshot()
      publish({
        online: true,
        receipt: result.receipt,
        snapshot: current,
        status: {...view.status!, revision: current.revision},
      })
    } else if (view.error) publish({...view, error: undefined})
    return result
  }
  const inspect = async (): Promise<SharedResult> =>
    closed ? disabled : {ok: true, status: view.status, snapshot: view.snapshot}
  return {
    view: () => view,
    isClosed: () => closed,
    join: inspect,
    inspect,
    inspectFresh: inspect,
    presence: inspect,
    recover: inspect,
    refresh: inspect,
    preflight: (edits, base) => run(() => bus.preview(edits, base)),
    begin: (edits, base) => run(() => bus.begin(edits, base)),
    commit: (edits) => run(() => bus.commit(edits)),
    submit: (edits, base) => run(() => bus.submit(edits, base)),
    cancel: () => run(bus.cancel),
    undo: () => run(bus.undo),
    redo: () => run(bus.redo),
    async renew() {
      return closed
        ? disabled
        : {
            ok: false,
            code: 'EXPIRED',
            message: 'Local edits do not use leases.',
          }
    },
    async receipt(requestId) {
      if (closed) return disabled
      const receipt = bus
        .record()
        .audit.find(
          (entry) =>
            entry.requestId === requestId &&
            entry.actor.id === options.actorId &&
            entry.actor.session === 'local' &&
            entry.actor.type === 'human',
        )
      return receipt
        ? {ok: true, receipt}
        : {ok: false, code: 'UNKNOWN', message: 'Unknown request'}
    },
    subscribe(listener) {
      if (!closed) listeners.add(listener)
      listener(view)
      return () => {
        listeners.delete(listener)
      }
    },
    async close() {
      if (!closed) {
        closed = true
        publish({...view, online: false, status: undefined})
        listeners.clear()
        await bus.cancel()
      }
      return {ok: true}
    },
  }
}
