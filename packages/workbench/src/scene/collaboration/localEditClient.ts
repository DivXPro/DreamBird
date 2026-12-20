import {clearPackedGeometryCache, copyGeometrySnapshot} from './geometryAssets'
import {createLocalEditBus, type LocalEditBus} from './editBus'
import type {LocalEditAuthorityOptions} from './authority'
import type {SharedClient, SharedView} from './client'
import {hasProjectAnimations, sharedRuntimeCapabilities} from './domain'
import type {SharedResult, SharedEdit} from './shared'

export function createLocalEditClient(
  options: LocalEditAuthorityOptions & {
    closeStorage?: () => void
    prepareEdit?: (
      state: unknown,
      edits: readonly SharedEdit[],
    ) => Promise<void>
  },
): SharedClient {
  let bus: LocalEditBus | undefined = createLocalEditBus(options)
  let closeStorage = options.closeStorage
  let closing: Promise<SharedResult> | undefined
  const pending = new Set<Promise<SharedResult>>()
  const snapshot = bus.snapshot()
  const listeners = new Set<(view: SharedView) => unknown>()
  const disabled = {
    ok: false,
    code: 'DISABLED',
    message: 'Session closed',
  } as const
  let view: SharedView = {
    online: true,
    snapshot,
    status: {
      revision: snapshot.revision,
      incarnation: snapshot.incarnation,
      canEdit: true,
      access: {
        ...sharedRuntimeCapabilities(options.domainContext),
        textures: !!options.domainContext?.textures,
        ...(options.domainContext?.models?.size && {models: true}),
        ...(hasProjectAnimations(snapshot.state, options.domainContext) && {
          animations: true,
        }),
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
    action: (current: LocalEditBus) => Promise<SharedResult>,
  ): Promise<SharedResult> {
    if (!bus) return disabled
    const operation = action(bus)
    pending.add(operation)
    let result: SharedResult
    try {
      result = await operation
    } finally {
      pending.delete(operation)
    }
    // A save already accepted by storage may commit while the editor closes.
    // Return its receipt to the caller without publishing a stale view.
    if (!bus) return result
    if (!result.ok) publish({...view, error: result})
    else if (result.receipt) {
      const current = result.snapshot
        ? copyGeometrySnapshot(result.snapshot)
        : bus.snapshot()
      publish({
        online: true,
        receipt: result.receipt,
        snapshot: current,
        status: {
          ...view.status!,
          revision: current.revision,
          access: {
            ...view.status!.access,
            animations:
              hasProjectAnimations(current.state, options.domainContext) ||
              undefined,
          },
        },
      })
    } else if (view.error) publish({...view, error: undefined})
    return result
  }
  function prepared(
    edits: readonly SharedEdit[] | undefined,
    action: (current: LocalEditBus) => Promise<SharedResult>,
  ) {
    const prepare = options.prepareEdit
    if (!prepare || !edits) return run(action)
    return run(async (current) => {
      try {
        await prepare(view.snapshot?.state, edits)
      } catch (error) {
        return {
          ok: false,
          code: 'INVALID',
          message: error instanceof Error ? error.message : 'Asset unavailable',
        }
      }
      return bus === current ? action(current) : disabled
    })
  }
  const inspect = async (): Promise<SharedResult> =>
    !bus ? disabled : {ok: true, status: view.status, snapshot: view.snapshot}
  return {
    view: () => view,
    isClosed: () => !bus,
    join: inspect,
    inspect,
    inspectFresh: inspect,
    presence: inspect,
    recover: () => run((current) => current.recover()),
    refresh: inspect,
    spatial: (edits, cursor, mode, guard) => {
      const batch = edits.map((e) => ({...e})),
        base = {...cursor}
      return prepared(batch, (current) =>
        current.spatial!(batch, base, mode, guard),
      )
    },
    preflight: (edits, base) =>
      prepared(edits, (current) => current.preview(edits, base)),
    begin: (edits, base) =>
      prepared(edits, (current) => current.begin(edits, base)),
    commit: (edits) => prepared(edits, (current) => current.commit(edits)),
    submit: (edits, base) =>
      prepared(edits, (current) => current.submit(edits, base)),
    cancel: () => run((current) => current.cancel()),
    undo: () => run((current) => current.undo()),
    redo: () => run((current) => current.redo()),
    async renew() {
      return !bus
        ? disabled
        : {
            ok: false,
            code: 'EXPIRED',
            message: 'Local edits do not use leases.',
          }
    },
    async receipt(requestId) {
      if (!bus) return disabled
      return bus.receipt(requestId)
    },
    subscribe(listener) {
      if (bus) listeners.add(listener)
      listener(view)
      return () => {
        listeners.delete(listener)
      }
    },
    close() {
      if (closing) return closing
      const current = bus!
      bus = undefined
      const release = closeStorage
      closeStorage = undefined
      // Defer draining until the current call has registered its promise,
      // including when a persistence adapter triggers closure synchronously.
      closing = Promise.resolve().then(async (): Promise<SharedResult> => {
        await Promise.allSettled(pending)
        await current.cancel()
        clearPackedGeometryCache()
        release?.()
        return {ok: true}
      })
      publish({online: false})
      listeners.clear()
      return closing
    },
  }
}
