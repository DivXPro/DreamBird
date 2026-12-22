import {
  aggregateAddresses,
  captureSharedSelection,
} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/Right/sharedSelection'
import React from 'react'
import useRefAndState from '@dreamerbird/workbench/utils/useRefAndState'
import usePresence, {
  PresenceFlag,
} from '@dreamerbird/workbench/uiComponents/usePresence'
import useContextMenu from '@dreamerbird/workbench/uiComponents/simpleContextMenu/useContextMenu'
import {val} from '@dreamerbird/dataverse'
import type {IAggregateKeyframeEditorProps} from './AggregateKeyframeEditor'
import type {IAggregateKeyframeEditorUtils} from './useAggregateKeyframeEditorUtils'
import {AggregateKeyframeVisualDot, HitZone} from './AggregateKeyframeVisualDot'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import {
  copyableKeyframesFromSelection,
  keyframesWithPaths,
} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/selections'
import type {KeyframeWithPathToPropFromCommonRoot} from '@dreamerbird/core/types/private'
import {commonRootOfPathsToProps} from '@dreamerbird/utils/pathToProp'
import DopeSnap from '@dreamerbird/workbench/panels/SequenceEditorPanel/RightOverlay/DopeSnap'
import type {
  PrimitivePropEditingOptions,
  PropWithChildrenEditingOptionsTree,
  SheetObjectEditingOptionsTree,
} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/Right/BasicKeyframedTrack/KeyframeEditor/useSingleKeyframeInlineEditorPopover'
import {useKeyframeInlineEditorPopover} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/Right/BasicKeyframedTrack/KeyframeEditor/useSingleKeyframeInlineEditorPopover'
import type {
  SequenceEditorTree_PrimitiveProp,
  SequenceEditorTree_PropWithChildren,
  SequenceEditorTree_SheetObject,
} from '@dreamerbird/workbench/panels/SequenceEditorPanel/layout/tree'
import type {KeyframeWithTrack} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/Right/collectAggregateKeyframes'
import {isProjectReadOnly} from '@dreamerbird/workbench/projectUserEditing'
import {selectKeyframes} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/Right/DopeSheetSelectionView'

type IAggregateKeyframeDotProps = {
  editorProps: IAggregateKeyframeEditorProps
  utils: IAggregateKeyframeEditorUtils
}

const isOptionsTreeNodeNotNull = (
  a: PropWithChildrenEditingOptionsTree | PrimitivePropEditingOptions | null,
): a is PropWithChildrenEditingOptionsTree | PrimitivePropEditingOptions =>
  a !== null

function sheetObjectBuild(
  viewModel: SequenceEditorTree_SheetObject,
  keyframes: KeyframeWithTrack[],
): SheetObjectEditingOptionsTree | null {
  const children = viewModel.children
    .map((a) =>
      a.type === 'propWithChildren'
        ? propWithChildrenBuild(a, keyframes)
        : primitivePropBuild(a, keyframes),
    )
    .filter(isOptionsTreeNodeNotNull)
  if (children.length === 0) return null
  return {
    type: 'sheetObject',
    sheetObject: viewModel.sheetObject,
    children,
  }
}
function propWithChildrenBuild(
  viewModel: SequenceEditorTree_PropWithChildren,
  keyframes: KeyframeWithTrack[],
): PropWithChildrenEditingOptionsTree | null {
  const children = viewModel.children
    .map((a) =>
      a.type === 'propWithChildren'
        ? propWithChildrenBuild(a, keyframes)
        : primitivePropBuild(a, keyframes),
    )
    .filter(isOptionsTreeNodeNotNull)
  if (children.length === 0) return null
  return {
    type: 'propWithChildren',
    pathToProp: viewModel.pathToProp,
    propConfig: viewModel.propConf,
    children,
  }
}
function primitivePropBuild(
  viewModelLeaf: SequenceEditorTree_PrimitiveProp,
  keyframes: KeyframeWithTrack[],
): PrimitivePropEditingOptions | null {
  const keyframe = keyframes.find((kf) => kf.track.id === viewModelLeaf.trackId)
  if (!keyframe) return null
  return {
    type: 'primitiveProp',
    keyframe: keyframe.kf,
    pathToProp: viewModelLeaf.pathToProp,
    propConfig: viewModelLeaf.propConf,
    sheetObject: viewModelLeaf.sheetObject,
    trackId: viewModelLeaf.trackId,
  }
}

export function AggregateKeyframeDot(
  props: React.PropsWithChildren<IAggregateKeyframeDotProps>,
) {
  const {cur} = props.utils

  const inlineEditorPopover = useKeyframeInlineEditorPopover(
    props.editorProps.viewModel.type === 'sheet'
      ? null
      : props.editorProps.viewModel.type === 'sheetObject'
        ? sheetObjectBuild(props.editorProps.viewModel, cur.keyframes)
            ?.children ?? null
        : propWithChildrenBuild(props.editorProps.viewModel, cur.keyframes)
            ?.children ?? null,
    val(props.editorProps.layoutP.sheet.address.projectId),
  )

  const presence = usePresence(props.utils.itemKey)
  presence.useRelations(
    () =>
      cur.keyframes.map((kf) => ({
        affects: kf.itemKey,
        flag: PresenceFlag.Primary,
      })),
    [
      // Hmm: Is this a valid fix for the changing size of the useEffect's dependency array?
      // also: does it work properly with selections?
      cur.keyframes
        .map((keyframeWithTrack) => keyframeWithTrack.track.id)
        .join('-'),
    ],
  )

  const [ref, node] = useRefAndState<HTMLDivElement | null>(null)

  const [contextMenu] = useAggregateKeyframeContextMenu(props, node)

  return (
    <>
      <HitZone
        data-aggregate-keyframe={cur.position}
        ref={ref}
        {...presence.attrs}
        // Need this for the dragging logic to be able to get the keyframe props
        // based on the position.
        {...DopeSnap.includePositionSnapAttrs(cur.position)}
        onClick={(event) => {
          if (!event.shiftKey)
            selectKeyframes(
              val(props.editorProps.layoutP),
              aggregateAddresses(cur.keyframes),
            )
        }}
        onDoubleClick={(e) =>
          props.editorProps.viewModel.type !== 'sheet'
            ? inlineEditorPopover.open(e, ref.current!)
            : null
        }
      />
      <AggregateKeyframeVisualDot
        flag={presence.flag}
        isAllHere={cur.allHere}
        isSelected={cur.selected}
      />
      {contextMenu}
      {inlineEditorPopover.node}
    </>
  )
}

function useAggregateKeyframeContextMenu(
  props: IAggregateKeyframeDotProps,
  target: HTMLDivElement | null,
) {
  return useContextMenu(target, {
    displayName: 'Aggregate Keyframe',
    projectId: val(props.editorProps.layoutP.sheet.address.projectId),
    readOnlyItems: () => {
      const {layoutP, selection} = props.editorProps
      const shared = captureSharedSelection(
        val(layoutP),
        selection,
        aggregateAddresses(props.utils.cur.keyframes),
      )
      if (!shared) return
      return [
        {
          type: 'normal',
          label: selection ? 'Copy (selection)' : 'Copy',
          callback: shared.copy,
        },
        {
          type: 'normal',
          label: selection ? 'Delete (selection)' : 'Delete',
          callback: shared.remove,
        },
      ]
    },
    items: () => {
      const viewModel = props.editorProps.viewModel
      const selection = props.editorProps.selection
      const projectId =
        viewModel.type === 'sheet'
          ? viewModel.sheet.address.projectId
          : viewModel.sheetObject.address.projectId

      return [
        {
          type: 'normal',
          label: selection ? 'Copy (selection)' : 'Copy',
          callback: () => {
            // see AGGREGATE_COPY_PASTE.md for explanation of this
            // code that makes some keyframes with paths for copying
            // to clipboard
            if (selection) {
              const {projectId, sheetId} =
                viewModel.type === 'sheet'
                  ? viewModel.sheet.address
                  : viewModel.sheetObject.address
              const copyableKeyframes = copyableKeyframesFromSelection(
                projectId,
                sheetId,
                selection,
              )
              getWorkbench().transaction((api) => {
                api.stateEditors.studio.ahistoric.setClipboardKeyframes(
                  copyableKeyframes,
                )
              })
            } else {
              const kfs: KeyframeWithPathToPropFromCommonRoot[] =
                props.utils.cur.keyframes.flatMap(
                  (kfWithTrack) =>
                    keyframesWithPaths({
                      ...kfWithTrack.track.sheetObject.address,
                      trackId: kfWithTrack.track.id,
                      keyframeIds: [kfWithTrack.kf.id],
                    }) ?? [],
                )

              const basePathRelativeToSheet =
                viewModel.type === 'sheet'
                  ? []
                  : viewModel.type === 'sheetObject'
                    ? [viewModel.sheetObject.address.objectKey]
                    : viewModel.type === 'propWithChildren'
                      ? [
                          viewModel.sheetObject.address.objectKey,
                          ...viewModel.pathToProp,
                        ]
                      : [] // should be unreachable unless new viewModel/leaf types are added
              const commonPath = commonRootOfPathsToProps([
                basePathRelativeToSheet,
                ...kfs.map((kf) => kf.pathToProp),
              ])

              const keyframesWithCommonRootPath = kfs.map(
                ({keyframe, pathToProp}) => ({
                  keyframe,
                  pathToProp: pathToProp.slice(commonPath.length),
                }),
              )
              getWorkbench().transaction((api) => {
                api.stateEditors.studio.ahistoric.setClipboardKeyframes(
                  keyframesWithCommonRootPath,
                )
              })
            }
          },
        },
        {
          type: 'normal',
          label: selection ? 'Delete (selection)' : 'Delete',
          callback: () => {
            if (isProjectReadOnly(projectId)) return
            if (selection) {
              selection.delete()
            } else {
              getWorkbench().transaction(({stateEditors}) => {
                for (const kfWithTrack of props.utils.cur.keyframes) {
                  stateEditors.coreByProject.historic.sheetsById.sequence.deleteKeyframes(
                    {
                      ...kfWithTrack.track.sheetObject.address,
                      keyframeIds: [kfWithTrack.kf.id],
                      trackId: kfWithTrack.track.id,
                    },
                  )
                }
              })
            }
          },
        },
      ]
    },
  })
}
