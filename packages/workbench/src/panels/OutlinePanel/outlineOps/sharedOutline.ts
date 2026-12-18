import {nanoid} from 'nanoid/non-secure'
import type {OutlineCollectionState} from '@dreamerbird/core/types/private/studio'
import type {ProjectId} from '@dreamerbird/core/types/public'
import {translate} from '@dreamerbird/workbench/i18n'
import {
  getOutlineEditing,
  type OutlineEditing,
  type OutlineCommand,
} from '@dreamerbird/workbench/projectUserEditing'
import {nextDefaultCollectionName} from './collectOutlineMenuItems'
import {
  setPendingCollectionRename,
  takePendingCollectionRename,
} from './pendingCollectionRename'

export type RenameAction = {guard: () => boolean; save: (name: string) => void}

// Capture identity and revision once per menu or inline edit. A disconnected
// menu must never fall back to the standalone Studio transaction handlers.
export function sharedOutline(projectId: ProjectId, editor: OutlineEditing) {
  const base = editor.revision()
  const current = () =>
    getOutlineEditing(projectId) === editor &&
    editor.ready() &&
    editor.revision() === base
  const allows = (uid: string, operation: string) =>
    current() && editor.accepts(uid, operation)
  function submit(commands: OutlineCommand[]) {
    if (!commands.length || !commands.every((c) => allows(c.uid, c.operation)))
      return Promise.resolve(false)
    return editor.submit(commands, base)
  }
  const collection = (id: string, ...args: unknown[]) => ({
    uid: 'collection:' + id,
    operation: 'collection',
    args,
  })
  function rename(
    uid: string,
    operation: 'display_name' | 'collection',
  ): RenameAction {
    return {
      guard: () => allows(uid, operation),
      save(name) {
        void submit([
          {
            uid,
            operation,
            args: operation === 'collection' ? ['rename', name] : [name.trim()],
          },
        ])
      },
    }
  }
  function members(keys: string[]) {
    const ids: string[] = []
    for (const key of keys) {
      const target = editor.target(key)
      if (!target) return
      ids.push(target.uid)
    }
    return ids
  }
  function create(collections: OutlineCollectionState[], keys: string[]) {
    const ids = members(keys)
    const id = nanoid(10)
    const name = nextDefaultCollectionName(collections, translate)
    return {
      type: 'normal' as const,
      label: translate('outline.ctx.newCollection'),
      enabled: !!ids && allows('collection:' + id, 'collection'),
      callback() {
        if (!ids || !current()) return
        const commands = [collection(id, 'create', name, [])]
        if (ids.length) {
          commands.push(collection(id, 'move', ids))
          setPendingCollectionRename(
            projectId,
            id,
            () => getOutlineEditing(projectId) === editor,
          )
        }
        void submit(commands).then((ok) => {
          if (!ok) takePendingCollectionRename(projectId, id)
        })
      },
    }
  }
  function move(
    keys: string[],
    collections: OutlineCollectionState[],
    destination?: string,
  ) {
    const ids = members(keys)
    if (!ids?.length) return []
    if (destination) return [collection(destination, 'move', ids)]
    return collections.flatMap((c) => {
      const selected = ids.filter((_, i) => c.members.includes(keys[i]))
      return selected.length ? [collection(c.id, 'remove', selected)] : []
    })
  }
  return {current, allows, submit, collection, rename, create, move}
}
