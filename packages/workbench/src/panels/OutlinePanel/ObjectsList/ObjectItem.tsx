import type SheetObject from '@dreamerbird/core/sheetObjects/SheetObject'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import React from 'react'
import BaseItem from '@dreamerbird/workbench/panels/OutlinePanel/BaseItem'
import {useVal} from '@dreamerbird/react'
import {outlineSelection} from '@dreamerbird/workbench/selectors'
import {useOutlineObjectMenu} from '@dreamerbird/workbench/panels/OutlinePanel/outlineOps/useOutlineObjectMenu'

export const ObjectItem: React.FC<{
  sheetObject: SheetObject
  depth: number
  overrideLabel?: string
}> = ({sheetObject, depth, overrideLabel}) => {
  const select = () => {
    getWorkbench()!.transaction(({stateEditors}) => {
      stateEditors.studio.historic.panels.outline.selection.set([
        {...sheetObject.address, type: 'SheetObject'},
      ])
    })
  }

  const selection = useVal(outlineSelection)

  const {targetRef, displayName, rename} = useOutlineObjectMenu(sheetObject)

  return (
    <BaseItem
      select={select}
      label={displayName ?? overrideLabel ?? sheetObject.address.objectKey}
      depth={depth}
      headerRef={targetRef}
      selectionStatus={
        selection.includes(sheetObject) ? 'selected' : 'not-selected'
      }
      rename={rename}
    />
  )
}
