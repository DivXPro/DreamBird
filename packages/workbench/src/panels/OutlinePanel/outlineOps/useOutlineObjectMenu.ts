import {guardedMenu} from '@dreamerbird/workbench/guardedMenu'
import {useCallback, useState} from 'react'
import {useVal} from '@dreamerbird/react'
import {val} from '@dreamerbird/dataverse'
import {nanoid as generateNonSecure} from 'nanoid/non-secure'
import type {
  ISheetObject,
  OutlineMenuItem,
  UnknownShorthandCompoundProps,
} from '@dreamerbird/core/types/public'
import type SheetObject from '@dreamerbird/core/sheetObjects/SheetObject'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import useChordial from '@dreamerbird/workbench/uiComponents/chordial/useChodrial'
import type {ChordialOpts} from '@dreamerbird/workbench/uiComponents/chordial/chordialInternals'
import {translate} from '@dreamerbird/workbench/i18n'
import {objectAddressKey} from './addressKey'
import {fingerprintOfConfig} from './fingerprint'
import {
  canCopySheetObject,
  canPasteSnapshot,
  copySheetObject,
  pasteSheetObject,
  readObjectClipboard,
} from './clipboard'
import {
  collectOutlineMenuItems,
  collectionsOfSheet,
  nextDefaultCollectionName,
} from './collectOutlineMenuItems'
import {
  createCollection,
  deleteOutlineObject,
  menuTargets,
  moveObjectsToCollection,
  setObjectDisplayName,
} from './stateOps'
import {setPendingCollectionRename} from './pendingCollectionRename'
import {sharedOutline, type RenameAction} from './sharedOutline'
import type {
  OutlineStructureDraft,
  OutlineStructureOperation,
} from './OutlineStructureEditor'
import {
  getProjectUserEditing,
  useOutlineEditing,
} from '@dreamerbird/workbench/projectUserEditing'

/**
 * 对象行的右键菜单 + 显示名 + 行内编辑态。
 * optsFn 在菜单点开那一刻才执行(ContextOverlay 调 optsFn()),
 * 内部用 val() 直读——菜单内容永远新鲜,无需为菜单订阅重渲染。
 * 显示名要显示在行上,所以单独 useVal 订阅。
 */
export function useOutlineObjectMenu(sheetObject: SheetObject) {
  const address = sheetObject.address
  const addressKey = objectAddressKey(address)
  const projectId = address.projectId

  const displayName = useVal(
    getWorkbench().atomP.historic.projects.stateByProjectId[projectId]
      .outlineNamesByObjectAddress[addressKey],
  )

  const editor = useOutlineEditing(address)
  const [structureDraft, setStructureDraft] = useState<OutlineStructureDraft>()
  const [renameAction, setRenameGuard] = useState<RenameAction | null>(null)
  const renameGuard = renameAction?.guard
  const cancelEditing = () => setRenameGuard(null)

  const optsFn = useCallback((): ChordialOpts => {
    const extensionsById = val(
      getWorkbench().ephemeralAtom.pointer.extensions.byId,
    )
    // 集合挂 sheet 维度(spec §4):菜单只列当前 sheet 的集合
    const allCollections =
      val(
        getWorkbench().atomP.historic.projects.stateByProjectId[projectId]
          .outlineCollections,
      ) ?? []
    const collections = collectionsOfSheet(
      allCollections,
      address.sheetId,
      address.sheetInstanceId,
    )
    const currentCollectionId = collections.find((c) =>
      c.members.includes(address.objectKey),
    )?.id

    const extensionItems: OutlineMenuItem[] = []
    for (const extension of Object.values(extensionsById)) {
      const contribution = extension?.outlineObjectMenu?.(
        sheetObject.publicApi as ISheetObject<UnknownShorthandCompoundProps>,
      )
      if (contribution) {
        for (const item of contribution.items) {
          // The built-in registry delete is replaced by the authoritative
          // deletion below. Host overrides still own their menu role.
          if (
            editor &&
            item.role === 'delete' &&
            extension?.id === '@dreamerbird/camera-outline-menu'
          )
            continue
          extensionItems.push(item)
        }
      }
    }

    if (editor) {
      const actions = sharedOutline(projectId, editor)
      const target = editor.target(address.objectKey)
      const uid = target?.uid ?? ''
      const keys = menuTargets(sheetObject)
      const deletion = target?.operations.find((op) =>
        ['delete', 'camera_delete', 'path_delete', 'anchor_delete'].includes(
          op,
        ),
      )
      const rename = actions.rename(uid, 'display_name')
      const items: ChordialOpts['items'] = [
        {
          type: 'normal',
          label: translate('outline.ctx.copy'),
          enabled: actions.current() && canCopySheetObject(sheetObject),
          callback: () => {
            if (actions.current()) copySheetObject(sheetObject)
          },
        },
        {
          type: 'normal',
          label: translate('outline.ctx.paste'),
          enabled: actions.current() && canPasteSnapshot(sheetObject),
          callback: () => {
            if (actions.current()) pasteSheetObject(sheetObject)
          },
        },
        {
          type: 'normal',
          label: translate('outline.ctx.rename'),
          enabled: rename.guard(),
          callback: () => {
            if (!rename.guard()) return
            setStructureDraft(undefined)
            setRenameGuard(rename)
          },
        },
      ]
      const structureOperations: OutlineStructureOperation[] = [
        'duplicate',
        'name',
        'parent',
        'makeIndependent',
      ]
      for (const operation of structureOperations) {
        if (!target?.operations.includes(operation)) continue
        const parents =
          operation === 'parent' ? editor.structureParents?.(uid) : undefined
        const guard = () =>
          (operation !== 'parent' || !!parents) &&
          actions.allows(uid, operation)
        items.push({
          type: 'normal',
          label: translate('shared.structure.' + operation),
          enabled: guard(),
          callback: () => {
            if (!guard()) return
            let value = parents?.current ?? ''
            if (operation === 'name') value = address.objectKey
            if (operation === 'duplicate') {
              const prefix = address.objectKey.replaceAll('/', '-').slice(0, 48)
              let n = 2
              while (editor.target(prefix + ' ' + n)) n++
              value = prefix + ' ' + n
            }
            setRenameGuard(null)
            setStructureDraft({
              operation,
              value,
              candidates: parents?.candidates,
              guard,
              valid(input) {
                if (operation === 'makeIndependent') return true
                if (operation === 'parent')
                  return (
                    !!parents &&
                    input !== parents.current &&
                    (input === '' ||
                      parents.candidates.some(({uid}) => uid === input))
                  )
                return (
                  input.length > 0 &&
                  input.length <= 64 &&
                  input.trim() === input &&
                  !input.includes('/') &&
                  !editor.target(input)
                )
              },
              save(input) {
                const args = []
                if (operation === 'duplicate') args.push(crypto.randomUUID())
                if (operation !== 'makeIndependent') args.push(input)
                void actions.submit([{uid, operation, args}])
              },
            })
          },
        })
      }
      const membership = (label: string, id?: string) => {
        const commands = actions.move(keys, collections, id)
        items.push({
          type: 'normal',
          label,
          enabled:
            commands.length > 0 &&
            commands.every((c) => actions.allows(c.uid, c.operation)),
          callback: () => {
            void actions.submit(commands)
          },
        })
      }
      for (const c of collections)
        if (c.id !== currentCollectionId)
          membership(
            translate('outline.ctx.moveToCollection', {name: c.name}),
            c.id,
          )
      if (currentCollectionId)
        membership(translate('outline.ctx.removeFromCollection'))
      items.push(actions.create(collections, keys))
      const guarded = guardedMenu(extensionItems, actions.current) ?? []
      for (const item of guarded) {
        items.push({
          type: 'normal',
          label: item.label,
          enabled: item.enabled,
          callback: item.onSelect,
        })
      }
      if (!guarded.some((item) => item.role === 'delete')) {
        const remove =
          deletion ??
          (uid.startsWith('property:') ? 'forget_object' : undefined)
        items.push(
          {type: 'separator'},
          {
            type: 'normal',
            label: translate('outline.ctx.delete'),
            enabled: !!remove && actions.allows(uid, remove),
            callback: () => {
              if (remove)
                void actions.submit([
                  {
                    uid,
                    operation: remove,
                    args: remove === 'forget_object' ? [address.objectKey] : [],
                  },
                ])
            },
          },
        )
      }
      return {title: address.objectKey, menuTitle: false, items}
    }

    const allItems = collectOutlineMenuItems({
      t: translate,
      clipboardSnapshot: canPasteSnapshot(sheetObject)
        ? readObjectClipboard()
        : undefined,
      targetFingerprint: fingerprintOfConfig(sheetObject.template.staticConfig),
      collections,
      currentCollectionId,
      extensionItems,
      handlers: {
        onCopy: () => copySheetObject(sheetObject),
        onPaste: () => pasteSheetObject(sheetObject),
        onStartRename: () => {
          const canRename = getProjectUserEditing(projectId).guard()
          setRenameGuard({
            guard: canRename,
            save: (value) => setObjectDisplayName(projectId, addressKey, value),
          })
        },
        onDelete: () => deleteOutlineObject(sheetObject),
        onMoveToCollection: (collectionId) =>
          moveObjectsToCollection(sheetObject, collectionId),
        onRemoveFromCollection: () => moveObjectsToCollection(sheetObject),
        onStartNewCollection: () => {
          const allCollections =
            val(
              getWorkbench().atomP.historic.projects.stateByProjectId[projectId]
                .outlineCollections,
            ) ?? []
          const collections = collectionsOfSheet(
            allCollections,
            address.sheetId,
            address.sheetInstanceId,
          )
          const id = generateNonSecure(10)
          const canRename = getProjectUserEditing(projectId).guard()
          createCollection(
            projectId,
            address.sheetId,
            address.sheetInstanceId,
            id,
            nextDefaultCollectionName(collections, translate),
            menuTargets(sheetObject),
          )
          setPendingCollectionRename(projectId, id, canRename)
        },
      },
    })
    return {
      title: `Object: ${address.objectKey}`,
      menuTitle: false,
      items: allItems,
    }
  }, [sheetObject, address, projectId, addressKey, editor])

  const {targetRef} = useChordial(optsFn, editor ? undefined : projectId)

  const submitEditing = useCallback(
    (value: string) => {
      if (renameGuard?.()) {
        renameAction?.save(value)
      }
      setRenameGuard(null)
    },
    [renameGuard, renameAction],
  )

  return {
    targetRef,
    displayName,
    sharedTarget: editor?.target(address.objectKey)?.uid,
    structureDraft: editor ? structureDraft : undefined,
    updateStructureDraft: (value: string) =>
      setStructureDraft((draft) => draft && {...draft, value}),
    dismissStructureDraft: () => setStructureDraft(undefined),
    rename: renameGuard
      ? {
          projectId,
          canSubmit: renameGuard,
          onSubmit: submitEditing,
          onCancel: cancelEditing,
        }
      : undefined,
  }
}
