import React, {createContext, useContext} from 'react'
import styled from 'styled-components'
import {Eye, EyeClosed} from '@phosphor-icons/react'
import type Sheet from '@dreamerbird/core/sheets/Sheet'
import type SheetObject from '@dreamerbird/core/sheetObjects/SheetObject'
import type {ObjectAddressKey} from '@dreamerbird/core/types/public'
import {sharedOutline} from '@dreamerbird/workbench/panels/OutlinePanel/outlineOps/sharedOutline'
import {selectedObjectKeys} from '@dreamerbird/workbench/panels/OutlinePanel/outlineOps/stateOps'
import {useVal} from '@dreamerbird/react'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import {outlineSelection} from '@dreamerbird/workbench/selectors'
import {translate} from '@dreamerbird/workbench/i18n'
import {
  getProjectUserEditing,
  useOutlineEditing,
  useProjectReadOnly,
} from '@dreamerbird/workbench/projectUserEditing'
import {
  moveRows,
  parseTreeLayout,
  selectRows,
  treeRegistry,
} from '@dreamerbird/workbench/panels/OutlinePanel/outlineOps/treeLayout'

export type TreeInteraction = {
  anchor?: string
  dragging?: {
    keys: string[]
    canDrop: () => boolean
    shared?: ReturnType<typeof sharedOutline>
  }
}
type TreeState = {
  primitives: Map<string, string>
  order: string[]
  membership: Map<string, string>
  collections: import('@dreamerbird/core/types/private/studio').OutlineCollectionState[]
  hidden: Set<string>
  interaction: TreeInteraction
}
export const TreeRows = createContext<TreeState | null>(null)

const EyeButton = styled.button`
  position: sticky;
  right: 0;
  display: grid;
  place-items: center;
  flex: 0 0 22px;
  height: 22px;
  margin-left: auto;
  padding: 0;
  color: inherit;
  opacity: 0.65;
  @media (hover: hover) {
    [data-header]:not(:hover):not([data-object-hidden]) > & {
      opacity: 0;
    }
  }
  background: transparent;
  border: none;
  border-radius: 4px;
  cursor: pointer;
  &:hover,
  &:focus-visible {
    background: var(--theatre-input-bg);
    opacity: 1;
  }
`

export function useTreeRow(
  sheet: Sheet,
  objects: SheetObject[],
  group?: string,
) {
  const tree = useContext(TreeRows)
  const {projectId, sheetId, sheetInstanceId} = sheet.address
  const readOnly = useProjectReadOnly(projectId)
  const editor = useOutlineEditing(sheet.address)
  const selected = useVal(outlineSelection)
  const keys = objects.map((o) => String(o.address.objectKey))
  const key = keys[0]
  const active =
    objects.length > 0 && objects.every((o) => selected.includes(o))
  const hidden = keys.length > 0 && keys.every((k) => tree?.hidden.has(k))
  const label = translate(hidden ? 'outline.show' : 'outline.hide')
  const targets = () => (!group && active ? selectedObjectKeys(sheet) : keys)
  const select = (e: React.MouseEvent<HTMLDivElement>) => {
    const toggle = e.ctrlKey || e.metaKey
    const current = selectedObjectKeys(sheet)
    const visible = e.shiftKey
      ? Array.from(
          e.currentTarget
            .closest('[data-tree-rows]')
            ?.querySelectorAll<HTMLElement>('[data-object-key]') ?? [],
        )
          .filter((row) => row.getClientRects().length)
          .map((row) => row.dataset.objectKey!)
      : []
    const next = group
      ? !toggle
        ? keys
        : active
          ? current.filter((k) => !keys.includes(k))
          : [...new Set([...current, ...keys])]
      : selectRows(
          visible,
          current,
          tree?.interaction.anchor,
          key,
          toggle,
          e.shiftKey,
        )
    if (tree && !e.shiftKey) tree.interaction.anchor = key

    getWorkbench().transaction(({stateEditors}) => {
      stateEditors.studio.historic.panels.outline.selection.set(
        next.flatMap((k) => {
          const obj = sheet.getObject(k as ObjectAddressKey)
          return obj ? [{...obj.address, type: 'SheetObject' as const}] : []
        }),
      )
    })
  }
  const sharedTree = editor && sharedOutline(projectId, editor)
  const eye = tree &&
    keys.length > 0 &&
    (!readOnly || sharedTree?.allows('scene:tree', 'tree_layout')) && (
      <EyeButton
        type="button"
        tabIndex={-1}
        onMouseDown={(event) => event.preventDefault()}
        title={label}
        aria-label={label}
        onClick={(e) => {
          e.stopPropagation()
          if (sharedTree && tree) {
            const next = new Set(tree.hidden)
            for (const k of targets()) hidden ? next.delete(k) : next.add(k)
            void sharedTree.submit([
              {
                uid: 'scene:tree',
                operation: 'tree_layout',
                args: ['hidden', [...next]],
              },
            ])
            return
          }
          if (getProjectUserEditing(projectId).readOnly) return
          const registry = treeRegistry(sheet.publicApi)
          const layout = parseTreeLayout(registry.value.layout)
          const updated = new Set(layout.hidden)
          for (const k of targets()) hidden ? updated.delete(k) : updated.add(k)
          getWorkbench().transaction(({set}) =>
            set(
              registry.props.layout,
              JSON.stringify({...layout, hidden: [...updated]}),
            ),
          )
        }}
      >
        {hidden ? <EyeClosed size={15} /> : <Eye size={15} />}
      </EyeButton>
    )
  const drag: React.HTMLAttributes<HTMLDivElement> =
    !tree || (editor ? !editor.ready() : readOnly)
      ? {}
      : {
          draggable: !group,
          onDragStart(e) {
            if (group) return
            const moving = new Set(targets())
            const shared = editor && sharedOutline(projectId, editor)
            tree.interaction.dragging = {
              shared,
              keys: tree.order.filter((k) => moving.has(k)),
              canDrop:
                shared?.current ?? getProjectUserEditing(projectId).guard(),
            }
            e.dataTransfer.setData('text/plain', key)
            e.dataTransfer.effectAllowed = 'move'
          },
          onDragEnd() {
            tree.interaction.dragging = undefined
          },
          onDragOver(e) {
            if (
              !tree.interaction.dragging ||
              (tree.interaction.dragging.shared &&
                !group &&
                !tree.interaction.dragging.shared.allows(
                  'scene:tree',
                  'tree_layout',
                )) ||
              (!group && tree.interaction.dragging.keys.includes(key))
            )
              return
            e.preventDefault()
            e.dataTransfer.dropEffect = 'move'
            const rect = e.currentTarget.getBoundingClientRect()
            e.currentTarget.dataset.drop = group
              ? 'inside'
              : e.clientY < rect.top + rect.height / 2
                ? 'before'
                : 'after'
          },
          onDragLeave(e) {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null))
              delete e.currentTarget.dataset.drop
          },
          onDrop(e) {
            const where = e.currentTarget.dataset.drop
            delete e.currentTarget.dataset.drop
            const drag = tree.interaction.dragging
            tree.interaction.dragging = undefined
            if (!drag?.canDrop() || !where) return
            e.preventDefault()
            e.stopPropagation()
            if (drag.shared) {
              const destination = group ?? tree.membership.get(key)
              const commands = drag.shared.move(
                drag.keys,
                tree.collections,
                destination,
              )
              if (!group)
                commands.push({
                  uid: 'scene:tree',
                  operation: 'tree_layout',
                  args: [
                    'order',
                    moveRows(tree.order, drag.keys, key, where === 'after'),
                  ],
                })
              void drag.shared.submit(commands)
              return
            }
            if (editor || getProjectUserEditing(projectId).readOnly) return
            const collectionId = group ?? tree.membership.get(key)
            const registry = treeRegistry(sheet.publicApi)
            const layout = parseTreeLayout(registry.value.layout)
            const order = group
              ? tree.order
              : moveRows(tree.order, drag.keys, key, where === 'after')
            getWorkbench().transaction(({stateEditors, set}) => {
              const outline =
                stateEditors.studio.historic.projects.stateByProjectId.outline
              for (const objectKey of drag.keys) {
                const previous = tree.membership.get(objectKey)
                if (previous === collectionId) continue
                if (collectionId)
                  outline.addCollectionMember({
                    projectId,
                    sheetId,
                    sheetInstanceId,
                    collectionId,
                    objectKey,
                  })
                else if (previous)
                  outline.removeCollectionMember({
                    projectId,
                    collectionId: previous,
                    objectKey,
                  })
              }
              set(registry.props.layout, JSON.stringify({...layout, order}))
            })
          },
        }
  return {
    select,
    active,
    hidden,
    eye,
    drag,
    primitive: tree?.primitives.get(key),
  }
}
