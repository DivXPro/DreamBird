import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import type {
  SheetAddress,
  WithoutSheetInstance,
} from '@dreamerbird/core/types/public'
import type {StudioSheetItemKey} from '@dreamerbird/core/types/private'

export function setCollapsedSheetItem(
  isCollapsed: boolean,
  toCollapse: {
    sheetAddress: WithoutSheetInstance<SheetAddress>
    sheetItemKey: StudioSheetItemKey
  },
) {
  getWorkbench().transaction(({stateEditors}) => {
    stateEditors.studio.ahistoric.projects.stateByProjectId.stateBySheetId.sequence.sequenceEditorCollapsableItems.set(
      {
        ...toCollapse.sheetAddress,
        studioSheetItemKey: toCollapse.sheetItemKey,
        isCollapsed,
      },
    )
  })
}
