import type {StudioState} from '@dreamerbird/core/types/private'
import type {SaazFront} from '@dreamerbird/saaz'
import type {
  IStateEditors,
  StateEditorsAPI,
} from '@dreamerbird/sync-server/state/schema'
import {createLocalCommandBus} from '@dreamerbird/workbench/localCommandBus'
import createTransactionPrivateApi from './createTransactionPrivateApi'
import type {
  CommitOrDiscardOrRecapture,
  ITransactionPrivateApi,
} from './StudioStore'

type Front = SaazFront<
  {$schemaVersion: number},
  IStateEditors,
  StateEditorsAPI,
  StudioState
>
type Edit = (api: ITransactionPrivateApi) => void
type Command =
  | {kind: 'replace'; id: string; edit: Edit}
  | {kind: 'transaction'; edit: Edit; undoable: boolean}
  | {
      kind: 'commit'
      draft: Pick<CommitOrDiscardOrRecapture, 'commit' | 'discard'>
      undoable: boolean
    }

function capture(edit: Edit) {
  return (draft: StudioState) => {
    let running = true
    try {
      edit(
        createTransactionPrivateApi(() => {
          if (!running)
            throw new Error(
              'You seem to have called the transaction api after studio.transaction() has finished running',
            )
        }, draft),
      )
    } finally {
      running = false
    }
  }
}

export function createStudioEditBus(front: Front) {
  const protectedProjects = new Map<string, symbol>()
  // A released project id can be reused. Never replay an old gesture against
  // its replacement, even if the replacement is now local.
  let generation = 0
  const invalidated = new Map<string, number>()
  const validate =
    (base: number): NonNullable<Parameters<Front['tx']>[3]> =>
    (ops) => {
      for (const {path} of ops) {
        const [area, section, key] = path
        if (area && area[1] !== 'historic') continue
        if (section && section[1] !== 'coreByProject') continue
        if (key ? protectedProjects.has(key[1]) : protectedProjects.size)
          throw new Error(
            'Shared project changes require an authorized edit bus',
          )
        if ((key ? invalidated.get(key[1]) ?? 0 : generation) > base)
          throw new Error('Project was replaced during the edit')
      }
    }

  const commands = createLocalCommandBus<Command, number, void>(
    (intent, base) => {
      if (intent.kind !== 'edit') return front[intent.kind](validate(base))
      const command = intent.edits
      if (command.kind === 'replace') {
        invalidated.set(command.id, ++generation)
        return front.tx(undefined, capture(command.edit), false)
      }
      if (command.kind === 'commit')
        return command.draft.commit(command.undoable)
      front.tx(
        undefined,
        capture(command.edit),
        command.undoable,
        validate(base),
      )
    },
    () => generation,
    (intent) => {
      // A busy rejection occurs before Saaz can consume the preview.
      if (intent.kind === 'edit' && intent.edits.kind === 'commit')
        intent.edits.draft.discard()
      throw new Error('Finish the active Studio transaction first')
    },
  )

  return {
    undo: commands.undo,
    redo: commands.redo,
    submit(edit: Edit, undoable: boolean) {
      commands.submit({kind: 'transaction', edit, undoable}, generation)
    },
    begin(edit: Edit) {
      const base = generation
      const draft = front.tempTx(
        undefined,
        capture(edit),
        undefined,
        validate(base),
      )
      return {
        commit: (undoable = true) =>
          commands.submit({kind: 'commit', draft, undoable}, base),
        discard: draft.discard,
        reset: draft.reset,
        recapture: (next: Edit) => draft.recapture(undefined, capture(next)),
      }
    },
    protect(id: string) {
      const connection = Symbol()
      protectedProjects.set(id, connection)
      return connection
    },
    connection: (id: string) => protectedProjects.get(id),
    // Only StudioStore's checked snapshot and teardown paths can replace
    // protected state. They do not create user history.
    replace(id: string, edit: Edit) {
      commands.submit({kind: 'replace', id, edit}, generation)
    },
    release(id: string) {
      protectedProjects.delete(id)
    },
  }
}
