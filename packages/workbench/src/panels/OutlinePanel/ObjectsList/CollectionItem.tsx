import React, {useEffect, useState} from 'react'
import {useVal} from '@dreamerbird/react'
import type Sheet from '@dreamerbird/core/sheets/Sheet'
import type {OutlineCollectionState} from '@dreamerbird/core/types/private/studio'
import type SheetObject from '@dreamerbird/core/sheetObjects/SheetObject'
import BaseItem from '@dreamerbird/workbench/panels/OutlinePanel/BaseItem'
import {ObjectItem} from './ObjectItem'
import {useCollapseStateInOutlinePanel} from '@dreamerbird/workbench/panels/OutlinePanel/outlinePanelUtils'
import useChordial from '@dreamerbird/workbench/uiComponents/chordial/useChodrial'
import type {ChordialOpts} from '@dreamerbird/workbench/uiComponents/chordial/chordialInternals'
import {translate} from '@dreamerbird/workbench/i18n'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import {
  deleteCollection,
  renameCollection,
} from '@dreamerbird/workbench/panels/OutlinePanel/outlineOps/stateOps'
import {takePendingCollectionRename} from '@dreamerbird/workbench/panels/OutlinePanel/outlineOps/pendingCollectionRename'
import {collectionsOfSheet} from '@dreamerbird/workbench/panels/OutlinePanel/outlineOps/collectOutlineMenuItems'
import {getProjectUserEditing} from '@dreamerbird/workbench/projectUserEditing'

/**
 * 伪集合行:不是对象,不参与选区;右键 = 重命名(行内)/删除集合
 * (解散分组,成员对象回到默认树,spec §4)。成员对象以 ObjectItem
 * 平铺其中(depth+1),折叠键 collection:{projectId}:{id}。
 */
export const CollectionItem: React.FC<{
  collection: OutlineCollectionState
  members: SheetObject[]
  sheet: Sheet
  depth: number
}> = ({collection, members, sheet, depth}) => {
  const projectId = sheet.address.projectId
  const {collapsed, setCollapsed} = useCollapseStateInOutlinePanel({
    type: 'collection',
    projectId,
    id: collection.id,
  })
  const [renameGuard, setRenameGuard] = useState<(() => boolean) | null>(null)
  const startRename = () => {
    const canRename = getProjectUserEditing(projectId).guard()
    if (canRename()) setRenameGuard(() => canRename)
  }
  const cancelRename = () => setRenameGuard(null)

  // 新建集合后在此处直接进改名输入态:创建动作登记了待改名 id,
  // 认领即清,只生效一次
  useEffect(() => {
    if (takePendingCollectionRename(projectId, collection.id)) startRename()
  }, [collection.id, projectId])

  const allCollections =
    useVal(
      getWorkbench().atomP.historic.projects.stateByProjectId[projectId]
        .outlineCollections,
    ) ?? []
  // 同名集合显示去重:只在当前 sheet 内比较(spec §4,跨 sheet 同名互不影响)
  const collections = collectionsOfSheet(
    allCollections,
    sheet.address.sheetId,
    sheet.address.sheetInstanceId,
  )
  const nameIndex = collections
    .filter((c) => c.name === collection.name)
    .findIndex((c) => c.id === collection.id)
  const label =
    nameIndex > 0 ? `${collection.name} (${nameIndex + 1})` : collection.name

  const {targetRef} = useChordial(
    (): ChordialOpts => ({
      title: collection.name,
      items: [
        {
          type: 'normal',
          label: translate('outline.ctx.rename'),
          callback: startRename,
        },
        {type: 'separator'},
        {
          type: 'normal',
          label: translate('outline.ctx.deleteCollection'),
          callback: () => deleteCollection(projectId, collection.id),
        },
      ],
    }),
    projectId,
  )

  return (
    <BaseItem
      label={label}
      depth={depth}
      headerRef={targetRef}
      selectionStatus="not-selectable"
      collapsed={collapsed}
      setIsCollapsed={setCollapsed}
      rename={
        renameGuard
          ? {
              projectId,
              canSubmit: renameGuard,
              onSubmit: (name) => {
                // 空白名保持现状:避免造出无名集合
                const trimmed = name.trim()
                if (trimmed !== '' && renameGuard()) {
                  renameCollection(projectId, collection.id, trimmed)
                }
                cancelRename()
              },
              onCancel: cancelRename,
            }
          : undefined
      }
    >
      {members.map((object) => (
        <ObjectItem
          key={object.address.objectKey}
          sheetObject={object}
          depth={depth + 1}
        />
      ))}
    </BaseItem>
  )
}
