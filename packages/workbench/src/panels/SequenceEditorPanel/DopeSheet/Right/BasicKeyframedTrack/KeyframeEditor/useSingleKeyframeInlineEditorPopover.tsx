import React from 'react'
import {
  useProjectReadOnly,
  getKeyframeEditing,
} from '@dreamerbird/workbench/projectUserEditing'
import usePopover from '@dreamerbird/workbench/uiComponents/Popover/usePopover'
import BasicPopover from '@dreamerbird/workbench/uiComponents/Popover/BasicPopover'
import {DeterminePropEditorForKeyframeTree} from './DeterminePropEditorForSingleKeyframe'
import type {ProjectId, SequenceTrackId} from '@dreamerbird/core/types/public'
import type SheetObject from '@dreamerbird/core/sheetObjects/SheetObject'
import type {
  PropTypeConfig_AllSimples,
  PropTypeConfig_Compound,
  PropTypeConfig_Enum,
  UnknownValidCompoundProps,
  BasicKeyframe,
} from '@dreamerbird/core/types/public'
import type {PathToProp} from '@dreamerbird/utils/pathToProp'

/** The editor that pops up when directly clicking a Keyframe. */
export function useKeyframeInlineEditorPopover(
  props: EditingOptionsTree[] | null,
  projectId: ProjectId,
) {
  const shared = useProjectReadOnly(projectId) && getKeyframeEditing(projectId)
  return usePopover(
    {debugName: 'useKeyframeInlineEditorPopover'},
    () => (
      <BasicPopover showPopoverEdgeTriangle>
        {props?.map((prop, index) => (
          <DeterminePropEditorForKeyframeTree
            key={index}
            {...prop}
            autoFocusInput={index === 0}
            indent={0}
          />
        ))}
      </BasicPopover>
    ),
    shared ? undefined : projectId,
  )
}

export type EditingOptionsTree =
  | SheetObjectEditingOptionsTree
  | PropWithChildrenEditingOptionsTree
  | PrimitivePropEditingOptions
export type SheetObjectEditingOptionsTree = {
  type: 'sheetObject'
  sheetObject: SheetObject
  children: EditingOptionsTree[]
}
export type PropWithChildrenEditingOptionsTree = {
  type: 'propWithChildren'
  propConfig: PropTypeConfig_Compound<UnknownValidCompoundProps>
  pathToProp: PathToProp
  children: EditingOptionsTree[]
}
export type PrimitivePropEditingOptions = {
  type: 'primitiveProp'
  keyframe: BasicKeyframe
  propConfig: PropTypeConfig_AllSimples | PropTypeConfig_Enum // note: enums are not implemented yet
  sheetObject: SheetObject
  trackId: SequenceTrackId
  pathToProp: PathToProp
}
