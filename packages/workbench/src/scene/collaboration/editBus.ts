import {expiredSpatial, spatialCurrent, type SpatialGuard} from './spatialGuard'
import {createLocalCommandBus} from '../../localCommandBus'
import {
  createLocalEditAuthority,
  type AuthorityRecord,
  type LocalEditAuthorityOptions,
} from './authority'
import {hasProjectAnimations, sharedRuntimeCapabilities} from './domain'
import {availableEdits, type describeEdits} from './editCapabilities'
import {matchesTransformEdit, sharedOperation} from './domainPipe'
import type {
  SharedEdit,
  SharedIntent,
  SharedCursor,
  SharedResult,
  SharedSnapshot,
} from './shared'

export interface EditBus {
  snapshot(): SharedSnapshot | undefined
  preview(edits: SharedEdit[], base: number): Promise<SharedResult>
  begin(edits: SharedEdit[], base: number): Promise<SharedResult>
  commit(edits?: SharedEdit[]): Promise<SharedResult>
  cancel(): Promise<SharedResult>
  submit(edits: SharedEdit[], base: number): Promise<SharedResult>
  undo(): Promise<SharedResult>
  redo(): Promise<SharedResult>
}

export interface TransactionBus extends EditBus {
  spatial?(
    edits: SharedEdit[],
    cursor: SharedCursor,
    mode: 'preflight' | 'begin' | 'submit',
    guard?: SpatialGuard,
  ): Promise<SharedResult>
  describeEdits: typeof describeEdits
  preflight: EditBus['preview']
  receipt(requestId: string): Promise<SharedResult>
  recover(): Promise<SharedResult>
  retry(): Promise<SharedResult>
}

export interface LocalEditBus extends TransactionBus {
  localCapabilities(): ReturnType<typeof sharedRuntimeCapabilities>
  snapshot(): SharedSnapshot
  record(): AuthorityRecord
}

export {createSharedEditBus} from './sharedEditBus'

const busy = {
  ok: false,
  code: 'LOCKED',
  message: 'Finish or cancel the active edit.',
} as const

export function createLocalEditBus({
  state,
  restore,
  ...options
}: LocalEditAuthorityOptions): LocalEditBus {
  if (options.persist && options.persistAsync)
    throw new Error('Use a single persistence adapter')
  let authority = createLocalEditAuthority({...options, state, restore})
  let saving = false
  let draft:
    | {
        guard?: SpatialGuard
        spatial?: boolean
        edits: SharedEdit[]
        base: number
      }
    | undefined

  // Keep at most one failed asynchronous save. Retry the identical candidate
  // (including its request ID) without re-evaluating a possibly stale intent.
  let retrySave: (() => Promise<SharedResult>) | undefined

  const spatialChecks = new WeakMap<SharedEdit[], SpatialGuard>()
  function guardedSubmit(
    edits: SharedEdit[],
    base: number,
    guard?: SpatialGuard,
  ) {
    const batch = edits.slice()
    if (guard) spatialChecks.set(batch, guard)
    return commands.submit(batch, base)
  }
  async function execute(
    intent: SharedIntent,
    base: number,
  ): Promise<SharedResult> {
    const guard =
      intent.kind === 'edit' ? spatialChecks.get(intent.edits) : undefined
    retrySave = undefined
    if (!options.persistAsync)
      return authority.execute(intent, base, crypto.randomUUID())
    const candidate = createLocalEditAuthority({
      ...options,
      state: undefined,
      restore: authority.record(),
    })
    const result = candidate.execute(intent, base, crypto.randomUUID())
    if (!result.ok) return result
    const persist = options.persistAsync
    async function save(): Promise<SharedResult> {
      if (saving || draft) return busy
      if (guard && !spatialCurrent(guard, options.spatialRevision)) {
        retrySave = undefined
        return expiredSpatial
      }
      saving = true
      try {
        await persist(candidate.record())
        authority = candidate
        retrySave = undefined
        return result
      } catch {
        retrySave = save
        return {
          ok: false,
          code: 'OFFLINE',
          message: 'Could not persist local changes.',
          nextAction: 'retry',
        }
      } finally {
        saving = false
      }
    }
    return save()
  }

  const commands = createLocalCommandBus<
    SharedEdit[],
    number,
    Promise<SharedResult>
  >(
    execute,
    () => authority.snapshot().revision,
    async () => busy,
    () => saving || !!draft,
  )

  return {
    localCapabilities: () => sharedRuntimeCapabilities(options.domainContext),
    snapshot: () => authority.snapshot(),
    record: () => authority.record(),
    describeEdits: () =>
      availableEdits({
        canEdit: true,
        access: {
          ...sharedRuntimeCapabilities(options.domainContext),
          textures: !!options.domainContext?.textures,
          ...(options.domainContext?.models?.size && {models: true}),
          ...(hasProjectAnimations(
            authority.snapshot().state,
            options.domainContext,
          ) && {animations: true}),
        },
      }),
    async receipt(requestId) {
      return authority.receipt(requestId)
    },
    async recover() {
      return retrySave
        ? retrySave()
        : {ok: true, snapshot: authority.snapshot()}
    },
    async retry() {
      return retrySave
        ? retrySave()
        : {ok: false, code: 'UNKNOWN', message: 'No pending save.'}
    },
    async spatial(edits, cursor, mode, guard) {
      if (
        !spatialCurrent(guard, options.spatialRevision) ||
        (guard?.revision !== undefined && !options.spatialRevision)
      )
        return expiredSpatial
      const current = authority.snapshot()
      if (
        current.scene !== cursor.scene ||
        current.incarnation !== cursor.incarnation ||
        current.revision !== cursor.revision
      )
        return {
          ok: false,
          code: 'CONFLICT',
          message: 'Spatial snapshot expired. Recompute.',
        }
      try {
        if (
          !edits.every((edit) =>
            ['position', 'rotate', 'scale'].includes(sharedOperation(edit)),
          )
        )
          throw new Error()
      } catch {
        return {
          ok: false,
          code: 'INVALID',
          message: 'Expected spatial transforms.',
        }
      }
      if (mode === 'preflight') return authority.preview(edits, cursor.revision)
      if (mode === 'submit') return guardedSubmit(edits, cursor.revision, guard)
      if (mode !== 'begin')
        return {
          ok: false,
          code: 'INVALID',
          message: 'Unknown spatial operation',
        }
      if (draft || saving) return busy
      const result = authority.preview(edits, cursor.revision)
      if (result.ok)
        draft = {
          base: cursor.revision,
          spatial: true,
          guard,
          edits: edits.map(({uid, source}) => ({uid, source})),
        }
      return result
    },
    async preflight(edits, base) {
      return authority.preview(edits, base)
    },
    async preview(edits, base) {
      return authority.preview(edits, base)
    },
    async begin(edits, base) {
      if (draft || saving) return busy
      const result = authority.preview(edits, base)
      if (result.ok)
        draft = {
          base,
          // Copy only the authorized byte range, not an entire backing frame.
          edits: edits.map(({uid, source, upload}) =>
            upload === undefined
              ? {uid, source}
              : {uid, source, upload: new Uint8Array(upload)},
          ),
        }
      return result
    },
    async commit(edits) {
      if (!draft)
        return {ok: false, code: 'EXPIRED', message: 'Begin the edit first.'}
      const reserved = draft
      draft = undefined
      if (reserved.spatial) {
        if (edits)
          return {
            ok: false,
            code: 'INVALID',
            message: 'Spatial proposals cannot be replaced.',
          }
        if (
          !spatialCurrent(reserved.guard, options.spatialRevision) ||
          reserved.base !== authority.snapshot().revision
        )
          return {
            ok: false,
            code: 'CONFLICT',
            message: 'Spatial snapshot expired.',
          }
      }
      if (edits) {
        try {
          if (
            edits.length !== reserved.edits.length ||
            !edits.every((edit, index) => {
              const initial = reserved.edits[index]
              return matchesTransformEdit(
                edit,
                initial,
                sharedOperation(initial),
              )
            })
          )
            throw new Error()
        } catch {
          return {
            ok: false,
            code: 'INVALID',
            message: 'Keep the reserved target and transform operation.',
          }
        }
      }
      if (reserved.spatial)
        return guardedSubmit(reserved.edits, reserved.base, reserved.guard)
      return commands.submit(edits ?? reserved.edits, reserved.base)
    },
    async cancel() {
      if (saving) return busy
      retrySave = undefined
      draft = undefined
      return {ok: true}
    },
    ...commands,
  }
}
