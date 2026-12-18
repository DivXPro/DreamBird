import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import type {CommitOrDiscardOrRecapture} from '@dreamerbird/workbench/StudioStore/StudioStore'
import useContextMenu from '@dreamerbird/workbench/uiComponents/simpleContextMenu/useContextMenu'
import useDrag from '@dreamerbird/workbench/uiComponents/useDrag'
import useRefAndState from '@dreamerbird/workbench/utils/useRefAndState'
import {val} from '@dreamerbird/dataverse'
import React from 'react'
import {useMemo, useRef} from 'react'
import usePopover from '@dreamerbird/workbench/uiComponents/Popover/usePopover'
import CurveEditorPopover, {
  isConnectionEditingInCurvePopover,
  EasingPopover,
} from './CurveEditorPopover/CurveEditorPopover'
import type {ISingleKeyframeEditorProps} from './SingleKeyframeEditor'
import type {IConnectorThemeValues} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/Right/keyframeRowUI/ConnectorLine'
import {ConnectorLine} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/Right/keyframeRowUI/ConnectorLine'
import {usePrism} from '@dreamerbird/react'
import type {KeyframeConnectionWithAddress} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/selections'
import {copyableKeyframesFromSelection} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/selections'
import {selectedKeyframeConnections} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/selections'

import type {BasicKeyframe} from '@dreamerbird/core'
import {__private} from '@dreamerbird/core'
import {
  isProjectReadOnly,
  getKeyframeEditing,
  useProjectReadOnly,
} from '@dreamerbird/workbench/projectUserEditing'

const {keyframeUtils} = __private

const POPOVER_MARGIN = 5

type IBasicKeyframeConnectorProps = ISingleKeyframeEditorProps

const BasicKeyframeConnector: React.FC<IBasicKeyframeConnectorProps> = (
  props,
) => {
  const {index, track} = props
  const cur = keyframeUtils.getSortedKeyframesCached(track.data.keyframes)[
    index
  ]
  const next = keyframeUtils.getSortedKeyframesCached(track.data.keyframes)[
    index + 1
  ]

  const [nodeRef, node] = useRefAndState<HTMLDivElement | null>(null)

  const projectId = props.leaf.sheetObject.address.projectId
  const shared =
    useProjectReadOnly(projectId) && !!getKeyframeEditing(projectId)
  const {
    node: popoverNode,
    toggle: togglePopover,
    close: closePopover,
  } = usePopover(
    () => {
      const rightDims = val(props.layoutP.rightDims)
      return {
        debugName: 'Connector',
        constraints: {
          minX: rightDims.screenX + POPOVER_MARGIN,
          maxX: rightDims.screenX + rightDims.width - POPOVER_MARGIN,
        },
      }
    },
    (canEdit) => (
      <SingleCurveEditorPopover
        {...props}
        closePopover={closePopover}
        canEdit={canEdit}
      />
    ),
    shared ? undefined : projectId,
  )

  const [contextMenu] = useConnectorContextMenu(props, node, cur, next)
  useDragKeyframe(node, props)

  const connectorLengthInUnitSpace = next.position - cur.position

  const isInCurveEditorPopoverSelection = usePrism(
    () =>
      isConnectionEditingInCurvePopover({
        ...props.leaf.sheetObject.address,
        trackId: props.leaf.trackId,
        left: cur,
        right: next,
      }),
    [props.leaf.sheetObject.address, props.leaf.trackId, cur, next],
  )

  const themeValues: IConnectorThemeValues = {
    isPopoverOpen: isInCurveEditorPopoverSelection,
    isSelected: props.selection !== undefined,
  }

  return (
    <>
      <ConnectorLine
        ref={nodeRef}
        connectorLengthInUnitSpace={connectorLengthInUnitSpace}
        {...themeValues}
        openPopover={(e) => {
          if (node) togglePopover(e, node)
        }}
      />
      {/* A portal still bubbles React clicks. Keep preset clicks off the connector. */}
      {popoverNode}
      {/* contextMenu is placed outside of the ConnectorLine so that clicking on
      the contextMenu does not count as clicking on the ConnectorLine */}
      {contextMenu}
    </>
  )
}
export default BasicKeyframeConnector

const SingleCurveEditorPopover: React.FC<
  IBasicKeyframeConnectorProps & {
    closePopover: (reason: string) => void
    canEdit: () => boolean
  }
> = React.forwardRef((props, ref) => {
  const {
    index,
    track: {data: trackData},
    selection,
  } = props
  const cur = keyframeUtils.getSortedKeyframesCached(trackData.keyframes)[index]
  const next = keyframeUtils.getSortedKeyframesCached(trackData.keyframes)[
    index + 1
  ]

  const trackId = props.leaf.trackId
  const address = props.leaf.sheetObject.address

  const selectedConnections = usePrism(
    () =>
      selectedKeyframeConnections(
        address.projectId,
        address.sheetId,
        selection,
      ).getValue(),
    [address, selection],
  )

  const curveConnection: KeyframeConnectionWithAddress = {
    left: cur,
    right: next,
    trackId,
    ...address,
  }

  return (
    <EasingPopover
      showPopoverEdgeTriangle={false}
      // @ts-ignore @todo
      ref={ref}
    >
      <CurveEditorPopover
        layoutP={props.layoutP}
        curveConnection={curveConnection}
        additionalConnections={selectedConnections}
        onRequestClose={props.closePopover}
        canEdit={props.canEdit}
      />
    </EasingPopover>
  )
})

function useDragKeyframe(
  node: HTMLDivElement | null,
  props: IBasicKeyframeConnectorProps,
) {
  const propsRef = useRef(props)
  propsRef.current = props

  const gestureHandlers = useMemo<Parameters<typeof useDrag>[1]>(() => {
    return {
      debugName: 'useDragKeyframe',
      lockCSSCursorTo: 'ew-resize',
      projectId: props.leaf.sheetObject.address.projectId,
      onDragStart(event) {
        const props = propsRef.current
        let tempTransaction: CommitOrDiscardOrRecapture | undefined
        if (isProjectReadOnly(props.leaf.sheetObject.address.projectId)) {
          return false
        }

        if (props.selection) {
          const {selection, leaf} = props
          const {sheetObject} = leaf
          return selection
            .getDragHandlers({
              ...sheetObject.address,
              domNode: node!,
              positionAtStartOfDrag: keyframeUtils.getSortedKeyframesCached(
                props.track.data.keyframes,
              )[props.index].position,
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
            tempTransaction = getWorkbench()!.tempTransaction(
              ({stateEditors}) => {
                stateEditors.coreByProject.historic.sheetsById.sequence.transformKeyframes(
                  {
                    ...propsAtStartOfDrag.leaf.sheetObject.address,
                    trackId: propsAtStartOfDrag.leaf.trackId,
                    keyframeIds: [
                      propsAtStartOfDrag.keyframe.id,
                      keyframeUtils.getSortedKeyframesCached(
                        propsAtStartOfDrag.track.data.keyframes,
                      )[propsAtStartOfDrag.index + 1].id,
                    ],
                    translate: delta,
                    scale: 1,
                    origin: 0,
                    snappingFunction: sequence.closestGridPosition,
                  },
                )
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
  }, [])

  useDrag(node, gestureHandlers)
}

function useConnectorContextMenu(
  props: IBasicKeyframeConnectorProps,
  node: HTMLDivElement | null,
  cur: BasicKeyframe,
  next: BasicKeyframe,
) {
  // TODO?: props.selection is undefined if only one of the connected keyframes is selected

  return useContextMenu(node, {
    displayName: 'Tween',
    projectId: props.leaf.sheetObject.address.projectId,
    items: () => {
      const copyableKeyframes = copyableKeyframesFromSelection(
        props.leaf.sheetObject.address.projectId,
        props.leaf.sheetObject.address.sheetId,
        props.selection,
      )

      return [
        {
          type: 'normal',
          label: copyableKeyframes.length > 0 ? 'Copy (selection)' : 'Copy',
          callback: () => {
            if (copyableKeyframes.length > 0) {
              getWorkbench().transaction((api) => {
                api.stateEditors.studio.ahistoric.setClipboardKeyframes(
                  copyableKeyframes,
                )
              })
            } else {
              getWorkbench().transaction((api) => {
                api.stateEditors.studio.ahistoric.setClipboardKeyframes([
                  {keyframe: cur, pathToProp: props.leaf.pathToProp},
                  {keyframe: next, pathToProp: props.leaf.pathToProp},
                ])
              })
            }
          },
        },
        {
          type: 'normal',
          label: props.selection ? 'Delete (selection)' : 'Delete',
          callback: () => {
            if (isProjectReadOnly(props.leaf.sheetObject.address.projectId)) {
              return
            }
            if (props.selection) {
              props.selection.delete()
            } else {
              getWorkbench().transaction(({stateEditors}) => {
                stateEditors.coreByProject.historic.sheetsById.sequence.deleteKeyframes(
                  {
                    ...props.leaf.sheetObject.address,
                    keyframeIds: [cur.id, next.id],
                    trackId: props.leaf.trackId,
                  },
                )
              })
            }
          },
        },
      ]
    },
  })
}
