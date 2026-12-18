import {val} from '@dreamerbird/dataverse'
import React, {useMemo, useRef} from 'react'
import {ConnectorLine} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/Right/keyframeRowUI/ConnectorLine'
import {AggregateKeyframePositionIsSelected} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/Right/AggregatedKeyframeTrack/AggregatedKeyframeTrack'
import usePopover from '@dreamerbird/workbench/uiComponents/Popover/usePopover'
import useRefAndState from '@dreamerbird/workbench/utils/useRefAndState'
import type {DragOpts} from '@dreamerbird/workbench/uiComponents/useDrag'
import type {CommitOrDiscardOrRecapture} from '@dreamerbird/workbench/StudioStore/StudioStore'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import useDrag from '@dreamerbird/workbench/uiComponents/useDrag'
import type {IAggregateKeyframeEditorUtils} from './useAggregateKeyframeEditorUtils'
import CurveEditorPopover, {
  EasingPopover,
} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/Right/BasicKeyframedTrack/KeyframeEditor/CurveEditorPopover/CurveEditorPopover'
import {useAggregateKeyframeEditorUtils} from './useAggregateKeyframeEditorUtils'
import type {IAggregateKeyframeEditorProps} from './AggregateKeyframeEditor'
import {
  copyableKeyframesFromSelection,
  keyframesWithPaths,
} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/selections'
import useContextMenu from '@dreamerbird/workbench/uiComponents/simpleContextMenu/useContextMenu'
import {commonRootOfPathsToProps} from '@dreamerbird/utils/pathToProp'
import type {KeyframeWithPathToPropFromCommonRoot} from '@dreamerbird/core/types/private'
import {__private} from '@dreamerbird/core'
import {
  isProjectReadOnly,
  getKeyframeEditing,
  useProjectReadOnly,
} from '@dreamerbird/workbench/projectUserEditing'

const {keyframeUtils} = __private

const POPOVER_MARGIN_PX = 5
export const AggregateCurveEditorPopover: React.FC<
  IAggregateKeyframeEditorProps & {
    closePopover: (reason: string) => void
    canEdit: () => boolean
  }
> = React.forwardRef((props, ref) => {
  const {allConnections} = useAggregateKeyframeEditorUtils(props)

  return (
    <EasingPopover
      showPopoverEdgeTriangle={false}
      // @ts-ignore @todo
      ref={ref}
    >
      <CurveEditorPopover
        layoutP={props.layoutP}
        curveConnection={allConnections[0]}
        additionalConnections={allConnections}
        onRequestClose={props.closePopover}
        canEdit={props.canEdit}
      />
    </EasingPopover>
  )
})

export const AggregateKeyframeConnector: React.FC<
  IAggregateKeyframeConnectorProps
> = (props) => {
  const [nodeRef, node] = useRefAndState<HTMLDivElement | null>(null)
  const {editorProps} = props
  const projectId = val(editorProps.layoutP.sheet.address.projectId)

  const [contextMenu] = useConnectorContextMenu(props, node)
  const [isDragging] = useDragKeyframe(node, props.editorProps)

  const shared =
    useProjectReadOnly(projectId) && !!getKeyframeEditing(projectId)
  const {
    node: popoverNode,
    toggle: togglePopover,
    close: closePopover,
  } = usePopover(
    () => {
      const rightDims = val(editorProps.layoutP.rightDims)

      return {
        debugName: 'Connector',
        constraints: {
          minX: rightDims.screenX + POPOVER_MARGIN_PX,
          maxX: rightDims.screenX + rightDims.width - POPOVER_MARGIN_PX,
        },
      }
    },
    (canEdit) => {
      return (
        <AggregateCurveEditorPopover
          {...editorProps}
          closePopover={closePopover}
          canEdit={canEdit}
        />
      )
    },
    shared ? undefined : projectId,
  )

  const {connected, isAggregateEditingInCurvePopover} = props.utils

  // We don't want to interrupt an existing drag, so in order to persist the dragged
  // html node, we just set the connector length to 0, but we don't remove it yet.
  return connected || isDragging ? (
    <>
      <ConnectorLine
        ref={nodeRef}
        connectorLengthInUnitSpace={connected ? connected.length : 0}
        isSelected={connected ? connected.selected : false}
        isPopoverOpen={isAggregateEditingInCurvePopover}
        openPopover={(e) => {
          if (node) togglePopover(e, node)
        }}
      />
      {popoverNode}
      {contextMenu}
    </>
  ) : (
    <></>
  )
}
type IAggregateKeyframeConnectorProps = {
  utils: IAggregateKeyframeEditorUtils
  editorProps: IAggregateKeyframeEditorProps
}
function useDragKeyframe(
  node: HTMLDivElement | null,
  editorProps: IAggregateKeyframeEditorProps,
) {
  const propsRef = useRef(editorProps)
  propsRef.current = editorProps
  const projectId =
    editorProps.viewModel.type === 'sheet'
      ? editorProps.viewModel.sheet.address.projectId
      : editorProps.viewModel.sheetObject.address.projectId

  const gestureHandlers = useMemo<DragOpts>(() => {
    return {
      debugName: 'useDragKeyframe',
      lockCSSCursorTo: 'ew-resize',
      projectId,
      onDragStart(event) {
        const props = propsRef.current
        let tempTransaction: CommitOrDiscardOrRecapture | undefined

        const keyframes = props.aggregateKeyframes[props.index].keyframes

        const {selection, viewModel} = props
        const address =
          viewModel.type === 'sheet'
            ? viewModel.sheet.address
            : viewModel.sheetObject.address
        if (isProjectReadOnly(address.projectId)) return false

        if (
          selection &&
          props.aggregateKeyframes[props.index].selected ===
            AggregateKeyframePositionIsSelected.AllSelected
        ) {
          return selection
            .getDragHandlers({
              ...address,
              domNode: node!,
              positionAtStartOfDrag:
                props.aggregateKeyframes[props.index].position,
            })
            .onDragStart(event)
        }

        const propsAtStartOfDrag = props
        const sequence = val(propsAtStartOfDrag.layoutP.sheet).getSequence()

        const toUnitSpace = val(
          propsAtStartOfDrag.layoutP.scaledSpace.toUnitSpace,
        )

        return {
          onDrag(dx, dy, event) {
            const delta = toUnitSpace(dx)
            if (tempTransaction) {
              tempTransaction.discard()
              tempTransaction = undefined
            }

            tempTransaction = getWorkbench().tempTransaction(
              ({stateEditors}) => {
                for (const keyframe of keyframes) {
                  const sortedKeyframes =
                    keyframeUtils.getSortedKeyframesCached(
                      keyframe.track.data.keyframes,
                    )
                  stateEditors.coreByProject.historic.sheetsById.sequence.transformKeyframes(
                    {
                      ...keyframe.track.sheetObject.address,
                      trackId: keyframe.track.id,
                      keyframeIds: [
                        keyframe.kf.id,
                        sortedKeyframes[
                          sortedKeyframes.indexOf(keyframe.kf) + 1
                        ].id,
                      ],
                      translate: delta,
                      scale: 1,
                      origin: 0,
                      snappingFunction: sequence.closestGridPosition,
                    },
                  )
                }
              },
            )
          },
          onDragEnd(dragHappened) {
            if (dragHappened) {
              if (tempTransaction) {
                tempTransaction.commit()
              }
            } else {
              if (tempTransaction) {
                tempTransaction.discard()
              }
            }
          },
        }
      },
    }
  }, [projectId])

  return useDrag(node, gestureHandlers)
}

function useConnectorContextMenu(
  props: IAggregateKeyframeConnectorProps,
  node: HTMLDivElement | null,
) {
  return useContextMenu(node, {
    displayName: 'Aggregate Tween',
    projectId: val(props.editorProps.layoutP.sheet.address.projectId),
    items: () => {
      // see AGGREGATE_COPY_PASTE.md for explanation of this
      // code that makes some keyframes with paths for copying
      // to clipboard
      const kfs = props.utils.allConnections.reduce(
        (acc, con) =>
          acc.concat(
            keyframesWithPaths({
              ...con,
              keyframeIds: [con.left.id, con.right.id],
            }) ?? [],
          ),
        [] as KeyframeWithPathToPropFromCommonRoot[],
      )

      const commonPath = commonRootOfPathsToProps(
        kfs.map((kf) => kf.pathToProp),
      )

      const keyframesWithCommonRootPath = kfs.map(({keyframe, pathToProp}) => ({
        keyframe,
        pathToProp: pathToProp.slice(commonPath.length),
      }))

      const viewModel = props.editorProps.viewModel
      const address =
        viewModel.type === 'sheet'
          ? viewModel.sheet.address
          : viewModel.sheetObject.address

      return [
        {
          type: 'normal',
          label: 'Copy',
          callback: () => {
            if (props.editorProps.selection) {
              const copyableKeyframes = copyableKeyframesFromSelection(
                address.projectId,
                address.sheetId,
                props.editorProps.selection,
              )
              getWorkbench().transaction((api) => {
                api.stateEditors.studio.ahistoric.setClipboardKeyframes(
                  copyableKeyframes,
                )
              })
            } else {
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
          label: 'Delete',
          callback: () => {
            if (isProjectReadOnly(address.projectId)) return
            if (props.editorProps.selection) {
              props.editorProps.selection.delete()
            } else {
              getWorkbench().transaction(({stateEditors}) => {
                for (const con of props.utils.allConnections) {
                  stateEditors.coreByProject.historic.sheetsById.sequence.deleteKeyframes(
                    {
                      ...address,
                      objectKey: con.objectKey,
                      keyframeIds: [con.left.id, con.right.id],
                      trackId: con.trackId,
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
