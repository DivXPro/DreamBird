import React, {useMemo, useRef} from 'react'
import styled from 'styled-components'

import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import type {CommitOrDiscardOrRecapture} from '@dreamerbird/workbench/StudioStore/StudioStore'
import useContextMenu from '@dreamerbird/workbench/uiComponents/simpleContextMenu/useContextMenu'
import type {
  DragOpts,
  DragHandlers,
} from '@dreamerbird/workbench/uiComponents/useDrag'
import useDrag from '@dreamerbird/workbench/uiComponents/useDrag'
import useRefAndState from '@dreamerbird/workbench/utils/useRefAndState'
import {val} from '@dreamerbird/dataverse'
import {useLockFrameStampPosition} from '@dreamerbird/workbench/panels/SequenceEditorPanel/FrameStampPositionProvider'
import {useCssCursorLock} from '@dreamerbird/workbench/uiComponents/PointerEventsHandler'
import DopeSnap from '@dreamerbird/workbench/panels/SequenceEditorPanel/RightOverlay/DopeSnap'
import {DOT_SIZE_PX} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/Right/keyframeRowUI/ConnectorLine'

import {
  captureSharedSelection,
  useSharedDelta,
} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/Right/sharedSelection'

import type {ISingleKeyframeEditorProps} from './SingleKeyframeEditor'
import {absoluteDims} from '@dreamerbird/workbench/utils/absoluteDims'
import {useLogger} from '@dreamerbird/workbench/uiComponents/useLogger'
import type {ILogger} from '@dreamerbird/utils/logger'
import {copyableKeyframesFromSelection} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/selections'
import {pointerEventsAutoInNormalMode} from '@dreamerbird/workbench/css'
import {
  collectKeyframeSnapPositions,
  snapToNone,
  snapToSome,
} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/Right/KeyframeSnapTarget'
import {useKeyframeInlineEditorPopover} from './useSingleKeyframeInlineEditorPopover'
import usePresence, {
  PresenceFlag,
} from '@dreamerbird/workbench/uiComponents/usePresence'
import {__private} from '@dreamerbird/core'
import {isProjectReadOnly} from '@dreamerbird/workbench/projectUserEditing'
import {selectKeyframes} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/Right/DopeSheetSelectionView'

function address({leaf, keyframe}: ISingleKeyframeEditorProps) {
  return {
    objectKey: leaf.sheetObject.address.objectKey,
    trackId: leaf.trackId,
    keyframeId: keyframe.id,
  }
}
function captureSharedKeyframe(props: ISingleKeyframeEditorProps) {
  return captureSharedSelection(val(props.layoutP), props.selection, [
    address(props),
  ])
}

const {keyframeUtils} = __private

const DOT_HOVER_SIZE_PX = DOT_SIZE_PX + 2

const dotTheme = {
  normalColor: 'var(--theatre-accent)',
  selectedColor: 'var(--theatre-ui-keyframe-selected, #F2C95C)',
  inlineEditorOpenColor: 'var(--theatre-ui-accent, #FCF3DC)',
  selectedAndInlineEditorOpenColor: 'var(--theatre-ui-accent-hover, #CBEBEA)',
}

const selectBackgroundForDiamond = ({
  $isSelected: isSelected,
  $isInlineEditorPopoverOpen: isInlineEditorPopoverOpen,
}: IDiamond) => {
  if (isSelected && isInlineEditorPopoverOpen) {
    return dotTheme.inlineEditorOpenColor
  } else if (isSelected) {
    return dotTheme.selectedColor
  } else if (isInlineEditorPopoverOpen) {
    return dotTheme.selectedAndInlineEditorOpenColor
  } else {
    return dotTheme.normalColor
  }
}

type IDiamond = {
  $isSelected: boolean
  $isInlineEditorPopoverOpen: boolean
  $flag: PresenceFlag | undefined
}

/** The keyframe diamond ◆ */
const Diamond = styled.div<IDiamond>`
  position: absolute;
  ${absoluteDims(DOT_SIZE_PX)}

  background: ${(props) => selectBackgroundForDiamond(props)};
  transform: rotateZ(45deg);

  ${(props) =>
    props.$flag === PresenceFlag.Primary
      ? 'outline: 2px solid var(--theatre-ui-text, white);'
      : ''};

  z-index: 1;
  pointer-events: none;
`

const Square = styled.div<IDiamond>`
  position: absolute;
  ${absoluteDims(DOT_SIZE_PX * 1.5)}

  background: ${(props) => selectBackgroundForDiamond(props)};

  ${(props) =>
    props.$flag === PresenceFlag.Primary
      ? 'outline: 2px solid var(--theatre-ui-text, white);'
      : ''};

  z-index: 1;
  pointer-events: none;
`

const HitZone = styled.div<{$isInlineEditorPopoverOpen: boolean}>`
  z-index: 1;
  cursor: ew-resize;

  position: absolute;
  ${absoluteDims(12)};
  ${pointerEventsAutoInNormalMode};

  & + ${Diamond} {
    ${(props) =>
      props.$isInlineEditorPopoverOpen ? absoluteDims(DOT_HOVER_SIZE_PX) : ''}
  }

  &:hover + ${Diamond} {
    ${absoluteDims(DOT_HOVER_SIZE_PX)}
  }
`

type ISingleKeyframeDotProps = ISingleKeyframeEditorProps

/** The ◆ you can grab onto in "keyframe editor" (aka "dope sheet" in other programs) */
const SingleKeyframeDot: React.FC<ISingleKeyframeDotProps> = (props) => {
  const logger = useLogger('SingleKeyframeDot', props.keyframe.id)
  const presence = usePresence(props.itemKey)
  const [ref, node] = useRefAndState<HTMLDivElement | null>(null)

  const [contextMenu] = useSingleKeyframeContextMenu(node, logger, props)
  const {
    node: inlineEditorPopover,
    toggle: toggleEditor,
    isOpen: isInlineEditorPopoverOpen,
  } = useKeyframeInlineEditorPopover(
    [
      {
        type: 'primitiveProp',
        keyframe: props.keyframe,
        pathToProp: props.leaf.pathToProp,
        propConfig: props.leaf.propConf,
        sheetObject: props.leaf.sheetObject,
        trackId: props.leaf.trackId,
      },
    ],
    props.leaf.sheetObject.address.projectId,
  )
  const [isDragging, preview] = useDragForSingleKeyframeDot(node, props, {
    onClickFromDrag(event) {
      if (!event.shiftKey) selectKeyframes(val(props.layoutP), [address(props)])
    },
  })

  const previewStyle =
    preview === undefined
      ? undefined
      : {
          translate:
            val(props.layoutP.scaledSpace.fromUnitSpace)(
              preview - props.keyframe.position,
            ) + 'px',
        }
  const showDiamond = !props.keyframe.type || props.keyframe.type === 'bezier'

  return (
    <>
      <HitZone
        data-shared-keyframe={JSON.stringify([
          props.leaf.sheetObject.address.objectKey,
          props.leaf.pathToProp,
          props.keyframe.id,
        ])}
        style={previewStyle}
        ref={ref}
        onClick={(event) => {
          if (
            !event.shiftKey &&
            isProjectReadOnly(props.leaf.sheetObject.address.projectId) &&
            !captureSharedKeyframe(props)
          )
            selectKeyframes(val(props.layoutP), [address(props)])
        }}
        onDoubleClick={(event) => toggleEditor(event, event.currentTarget)}
        $isInlineEditorPopoverOpen={isInlineEditorPopoverOpen}
        {...presence.attrs}
      />
      {showDiamond ? (
        <Diamond
          style={previewStyle}
          $isSelected={!!props.selection}
          $isInlineEditorPopoverOpen={isInlineEditorPopoverOpen}
          $flag={presence.flag}
        />
      ) : (
        <Square
          style={previewStyle}
          $isSelected={!!props.selection}
          $isInlineEditorPopoverOpen={isInlineEditorPopoverOpen}
          $flag={presence.flag}
        />
      )}
      {inlineEditorPopover}
      {contextMenu}
    </>
  )
}

export default SingleKeyframeDot

function useSingleKeyframeContextMenu(
  target: HTMLDivElement | null,
  logger: ILogger,
  props: ISingleKeyframeDotProps,
) {
  return useContextMenu(target, {
    projectId: props.leaf.sheetObject.address.projectId,
    displayName: 'Keyframe',
    readOnlyItems: () => {
      const shared = captureSharedKeyframe(props)
      if (!shared) return
      return [
        {
          type: 'normal',
          label: props.selection ? 'Copy (selection)' : 'Copy',
          callback: shared.copy,
        },
        {
          type: 'normal',
          label: props.selection ? 'Delete (selection)' : 'Delete',
          callback: shared.remove,
        },
      ]
    },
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
              getWorkbench!().transaction((api) => {
                api.stateEditors.studio.ahistoric.setClipboardKeyframes(
                  copyableKeyframes,
                )
              })
            } else {
              getWorkbench!().transaction((api) => {
                api.stateEditors.studio.ahistoric.setClipboardKeyframes([
                  {keyframe: props.keyframe, pathToProp: props.leaf.pathToProp},
                ])
              })
            }
          },
        },
        {
          type: 'normal',
          label:
            props.selection !== undefined ? 'Delete (selection)' : 'Delete',
          callback: () => {
            if (isProjectReadOnly(props.leaf.sheetObject.address.projectId)) {
              return
            }
            if (props.selection) {
              props.selection.delete()
            } else {
              getWorkbench()!.transaction(({stateEditors}) => {
                stateEditors.coreByProject.historic.sheetsById.sequence.deleteKeyframes(
                  {
                    ...props.leaf.sheetObject.address,
                    keyframeIds: [props.keyframe.id],
                    trackId: props.leaf.trackId,
                  },
                )
              })
            }
          },
        },
      ]
    },
    onOpen() {
      logger._debug('Show keyframe', props)
    },
  })
}

function useDragForSingleKeyframeDot(
  node: HTMLDivElement | null,
  props: ISingleKeyframeDotProps,
  options: {
    /**
     * hmm: this is a hack so we can actually receive the
     * {@link MouseEvent} from the drag event handler and use
     * it for positioning the popup.
     */
    onClickFromDrag(dragStartEvent: MouseEvent): void
  },
): [isDragging: boolean, preview: number | undefined] {
  const delta = useSharedDelta(props.leaf.sheetObject.address.projectId, [
    address(props),
  ])
  const preview =
    delta === undefined ? undefined : props.keyframe.position + delta
  const propsRef = useRef(props)
  propsRef.current = props

  const {onClickFromDrag} = options

  const useDragOpts = useMemo<DragOpts>(() => {
    function start(
      event: MouseEvent,
      shared?: ReturnType<typeof captureSharedKeyframe>,
    ): DragHandlers | false {
      const props = propsRef.current
      const tracksByObject = val(
        getWorkbench()!.atomP.historic.coreByProject[
          props.leaf.sheetObject.address.projectId
        ].sheetsById[props.leaf.sheetObject.address.sheetId].sequence
          .tracksByObject,
      )!

      const snapPositions = collectKeyframeSnapPositions(
        tracksByObject,
        // Calculate all the valid snap positions in the sequence editor,
        // excluding this keyframe, and any selection it is part of.
        (frame, {trackId, objectKey}) =>
          !(
            frame.id === props.keyframe.id &&
            trackId === props.leaf.trackId &&
            objectKey === props.leaf.sheetObject.address.objectKey
          ) &&
          !props.selection?.byObjectKey[objectKey]?.byTrackId[trackId]
            ?.byKeyframeId[frame.id],
      )

      snapToSome(snapPositions)

      if (!shared && props.selection) {
        const {selection, leaf} = props
        const {sheetObject} = leaf
        const handlers = selection
          .getDragHandlers({
            ...sheetObject.address,
            domNode: node!,
            positionAtStartOfDrag: keyframeUtils.getSortedKeyframesCached(
              props.track.data.keyframes,
            )[props.index].position,
          })
          .onDragStart(event)

        return (
          handlers && {
            ...handlers,
            onClick: onClickFromDrag,
            onDragEnd: (...args) => {
              handlers.onDragEnd?.(...args)
              snapToNone()
            },
          }
        )
      }

      const propsAtStartOfDrag = props
      const toUnitSpace = val(
        propsAtStartOfDrag.layoutP.scaledSpace.toUnitSpace,
      )

      if (shared) {
        // Keep the preview in the dot. Only the authority may change the track.
        const grid = val(props.layoutP.sheet).getSequence().closestGridPosition
        const drag = shared.drag()
        return {
          onClick: onClickFromDrag,
          onDrag(dx, _, event) {
            const target =
              DopeSnap.checkIfMouseEventSnapToPos(event, {ignore: node}) ??
              props.keyframe.position + toUnitSpace(dx)
            drag.preview(grid(Math.max(0, target)))
          },
          onDragEnd(moved) {
            snapToNone()
            drag.end(moved)
          },
        }
      }

      let tempTransaction: CommitOrDiscardOrRecapture | undefined

      return {
        onDrag(dx, dy, event) {
          const original = keyframeUtils.getSortedKeyframesCached(
            propsAtStartOfDrag.track.data.keyframes,
          )[propsAtStartOfDrag.index]
          const newPosition = Math.max(
            // check if our event hoversover a [data-pos] element
            DopeSnap.checkIfMouseEventSnapToPos(event, {
              ignore: node,
            }) ??
              // if we don't find snapping target, check the distance dragged + original position
              original.position + toUnitSpace(dx),
            // sanitize to minimum of zero
            0,
          )

          tempTransaction?.discard()
          tempTransaction = undefined
          tempTransaction = getWorkbench()!.tempTransaction(
            ({stateEditors}) => {
              stateEditors.coreByProject.historic.sheetsById.sequence.replaceKeyframes(
                {
                  ...propsAtStartOfDrag.leaf.sheetObject.address,
                  trackId: propsAtStartOfDrag.leaf.trackId,
                  keyframes: [{...original, position: newPosition}],
                  snappingFunction: val(
                    propsAtStartOfDrag.layoutP.sheet,
                  ).getSequence().closestGridPosition,
                },
              )
            },
          )
        },
        onDragEnd(dragHappened) {
          if (dragHappened) {
            tempTransaction?.commit()
          } else {
            tempTransaction?.discard()
          }

          snapToNone()
        },
        onClick(ev) {
          onClickFromDrag(ev)
        },
      }
    }
    return {
      debugName: 'KeyframeDot/useDragKeyframe',
      projectId: props.leaf.sheetObject.address.projectId,
      cancelOnEscape: true,
      onDragStart(event) {
        if (
          isProjectReadOnly(propsRef.current.leaf.sheetObject.address.projectId)
        )
          return false
        return start(event)
      },
      onReadOnlyDragStart(event) {
        const shared = captureSharedKeyframe(propsRef.current)
        return shared ? start(event, shared) : false
      },
    }
  }, [node, onClickFromDrag, props.leaf.sheetObject.address.projectId])

  const [isDragging] = useDrag(node, useDragOpts)

  // Lock frame stamp to the current position of the dragged keyframe instead of
  // the mouse position, so that it appears centered above the keyframe even
  // regardless of where in the hit zone of the keyframe the mouse is located.
  useLockFrameStampPosition(isDragging, preview ?? props.keyframe.position)
  useCssCursorLock(isDragging, 'draggingPositionInSequenceEditor', 'ew-resize')

  return [isDragging, preview]
}
