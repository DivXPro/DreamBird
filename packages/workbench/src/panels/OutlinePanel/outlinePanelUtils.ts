import type {ProjectId} from '@dreamerbird/core/types/public'
import type Project from '@dreamerbird/core/projects/Project'
import {useCallback} from 'react'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import {useVal} from '@dreamerbird/react'
import type Sheet from '@dreamerbird/core/sheets/Sheet'

export function useCollapseStateInOutlinePanel(
  item:
    | Project
    | Sheet
    | {type: 'namespace'; sheet: Sheet; path: string[]}
    | {type: 'collection'; projectId: ProjectId; id: string},
): {
  collapsed: boolean
  setCollapsed: (collapsed: boolean) => void
} {
  const itemKey =
    item.type === 'namespace'
      ? `namespace:${item.sheet.address.sheetId}:${item.path.join('/')}`
      : item.type === 'collection'
        ? `collection:${item.projectId}:${item.id}`
        : item.type === 'Theatre_Project'
          ? 'project'
          : item.type === 'Theatre_Sheet'
            ? `sheetInstance:${item.address.sheetId}:${item.address.sheetInstanceId}`
            : 'unknown'

  const projectId =
    item.type === 'namespace'
      ? item.sheet.address.projectId
      : item.type === 'collection'
        ? item.projectId
        : item.address.projectId

  const isCollapsed =
    useVal(
      getWorkbench().atomP.ahistoric.projects.stateByProjectId[projectId]
        .collapsedItemsInOutline[itemKey],
    ) ?? false

  const setCollapsed = useCallback(
    (isCollapsed: boolean) => {
      getWorkbench().transaction(({stateEditors}) => {
        stateEditors.studio.ahistoric.projects.stateByProjectId.collapsedItemsInOutline.set(
          {projectId, isCollapsed, itemKey: itemKey},
        )
      })
    },
    [itemKey],
  )

  return {collapsed: isCollapsed, setCollapsed}
}
