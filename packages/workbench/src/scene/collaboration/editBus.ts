import {
  createLocalEditAuthority,
  type AuthorityRecord,
  type LocalEditAuthorityOptions,
} from './authority'
import type {SharedClient} from './client'
import {matchesTransformEdit, sharedOperation} from './domainPipe'
import type {
  SharedEdit,
  SharedIntent,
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

export interface LocalEditBus extends EditBus {
  snapshot(): SharedSnapshot
  record(): AuthorityRecord
}

export function createSharedEditBus(client: SharedClient): EditBus {
  return {
    snapshot: () => client.view().snapshot,
    preview: client.preflight,
    begin: client.begin,
    commit: client.commit,
    cancel: client.cancel,
    submit: client.submit,
    undo: client.undo,
    redo: client.redo,
  }
}

const busy = {
  ok: false,
  code: 'LOCKED',
  message: 'Finish or cancel the active edit.',
} as const

export function createLocalEditBus(
  options: LocalEditAuthorityOptions,
): LocalEditBus {
  if (options.persist && options.persistAsync)
    throw new Error('Use a single persistence adapter')
  let authority = createLocalEditAuthority(options)
  let saving = false
  let draft: {edits: SharedEdit[]; base: number} | undefined

  async function submit(
    intent: SharedIntent,
    base: number,
  ): Promise<SharedResult> {
    if (saving) return busy
    if (!options.persistAsync)
      return authority.execute(intent, base, crypto.randomUUID())
    const candidate = createLocalEditAuthority({
      ...options,
      restore: authority.record(),
    })
    const result = candidate.execute(intent, base, crypto.randomUUID())
    if (!result.ok) return result
    saving = true
    try {
      await options.persistAsync(candidate.record())
      authority = candidate
      return result
    } catch {
      return {
        ok: false,
        code: 'OFFLINE',
        message: 'Could not persist local changes.',
      }
    } finally {
      saving = false
    }
  }

  async function history(kind: 'undo' | 'redo'): Promise<SharedResult> {
    return draft ? busy : submit({kind}, authority.snapshot().revision)
  }

  return {
    snapshot: () => authority.snapshot(),
    record: () => authority.record(),
    async preview(edits, base) {
      return authority.preview(edits, base)
    },
    async begin(edits, base) {
      if (draft || saving) return busy
      const result = authority.preview(edits, base)
      if (result.ok) draft = {edits: structuredClone(edits), base}
      return result
    },
    async commit(edits) {
      if (!draft)
        return {ok: false, code: 'EXPIRED', message: 'Begin the edit first.'}
      const reserved = draft
      draft = undefined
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
      return submit(
        {kind: 'edit', edits: edits ?? reserved.edits},
        reserved.base,
      )
    },
    async cancel() {
      draft = undefined
      return {ok: true}
    },
    async submit(edits, base) {
      return draft ? busy : submit({kind: 'edit', edits}, base)
    },
    undo: () => history('undo'),
    redo: () => history('redo'),
  }
}
