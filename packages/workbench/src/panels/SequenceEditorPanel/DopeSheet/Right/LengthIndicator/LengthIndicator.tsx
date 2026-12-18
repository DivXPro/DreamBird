import {
  beginSharedLengthEdit,
  type SharedLengthEdit,
} from '@dreamerbird/workbench/panels/SequenceEditorPanel/lengthEditing'
import {useSequenceLengthEditing} from '@dreamerbird/workbench/projectUserEditing'
import {usePrism, useVal} from '@dreamerbird/react'
import type {Pointer} from '@dreamerbird/dataverse'
import {val} from '@dreamerbird/dataverse'
import {timelineFormatter} from '@dreamerbird/workbench/panels/SequenceEditorPanel/timelineView'
import React, {useMemo, useRef} from 'react'
import styled from 'styled-components'
import type {SequenceEditorPanelLayout} from '@dreamerbird/workbench/panels/SequenceEditorPanel/layout/layout'
import {zIndexes} from '@dreamerbird/workbench/panels/SequenceEditorPanel/SequenceEditorPanel'
import {topStripHeight} from '@dreamerbird/workbench/panels/SequenceEditorPanel/RightOverlay/TopStrip'
import useRefAndState from '@dreamerbird/workbench/utils/useRefAndState'
import type {CommitOrDiscardOrRecapture} from '@dreamerbird/workbench/StudioStore/StudioStore'
import useDrag from '@dreamerbird/workbench/uiComponents/useDrag'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import usePopover from '@dreamerbird/workbench/uiComponents/Popover/usePopover'
import {
  includeLockFrameStampAttrs,
  useLockFrameStampPosition,
} from '@dreamerbird/workbench/panels/SequenceEditorPanel/FrameStampPositionProvider'
import {GoChevronLeft, GoChevronRight} from 'react-icons/go'
import LengthEditorPopover from './LengthEditorPopover'
import {pointerEventsAutoInNormalMode} from '@dreamerbird/workbench/css'
import BasicPopover from '@dreamerbird/workbench/uiComponents/Popover/BasicPopover'

const coverWidth = 1000

const colors = {
  stripNormal: `var(--theatre-ui-recessed, #0000006c)`,
  stripActive: `var(--theatre-ui-hover, #000000)`,
}

const Strip = styled.div`
  position: absolute;
  top: 0;
  left: 0;
  width: 4px;
  z-index: ${() => zIndexes.lengthIndicatorStrip};
  pointer-events: none;

  &:after {
    display: block;
    content: ' ';
    position: absolute;
    /* top: ${topStripHeight}px; */
    top: 0;
    bottom: 0;
    left: -1px;
    width: 1px;
    background-color: ${colors.stripNormal};
  }

  &:hover:after,
  &.dragging:after {
    background-color: ${colors.stripActive};
  }
`

const ThumbContainer = styled.div`
  position: absolute;
  top: ${topStripHeight - 15}px;
  width: 100px;
  left: -50px;
  pointer-events: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  z-index: 1;
`

const Tooltip = styled.div`
  margin-top: 8px;
  font-size: 10px;
  white-space: nowrap;
  padding: 2px 8px;
  border-radius: 2px;
  ${pointerEventsAutoInNormalMode};
  cursor: ew-resize;
  color: var(--theatre-ui-secondary, #464646);
  background-color: var(--theatre-ui-input, #0000004d);
  display: none;

  ${Strip}:hover &, ${Strip}.dragging & {
    display: block;
    color: var(--theatre-text-primary);
    background-color: ${colors.stripActive};
  }
`

const Tumb = styled.div`
  font-size: 10px;
  white-space: nowrap;
  padding: 1px 2px;
  border-radius: 2px;
  ${pointerEventsAutoInNormalMode};
  justify-content: center;
  align-items: center;
  cursor: ew-resize;
  color: var(--theatre-ui-secondary, #5d5d5d);
  background-color: var(--theatre-ui-input, #191919);

  ${Strip}:hover &, ${Strip}.dragging & {
    color: var(--theatre-text-primary);
    background-color: ${colors.stripActive};

    & > svg:first-child {
      margin-right: -1px;
    }
  }

  & > svg:first-child {
    margin-right: -4px;
  }
`

const Cover = styled.div`
  position: absolute;
  top: 0;
  left: 0;
  background-color: var(--theatre-ui-recessed, rgb(23 23 23 / 43%));
  width: ${coverWidth}px;
  z-index: ${() => zIndexes.lengthIndicatorCover};
  transform-origin: left top;

  ${Strip}.dragging ~ &, ${Strip}:hover ~ & {
    background-color: var(--theatre-ui-hover, rgb(23 23 23 / 60%));
  }
`

type IProps = {
  layoutP: Pointer<SequenceEditorPanelLayout>
}

const RENDER_OUT_OF_VIEW_X = -10000

/**
 * This appears at the end of the sequence where you can adjust the length of the sequence.
 * Kinda looks like `< >` at the top bar at end of the sequence editor.
 */
const LengthIndicator: React.FC<IProps> = ({layoutP}) => {
  const sheet = useVal(layoutP.sheet)
  const projectId = sheet.address.projectId
  const editor = useSequenceLengthEditing(sheet.address)
  const pending = useRef<SharedLengthEdit | undefined>(undefined)
  const [nodeRef, node] = useRefAndState<HTMLDivElement | null>(null)
  const [isDragging, preview] = useDragBulge(node, {layoutP}, projectId)
  const {
    node: popoverNode,
    toggle: togglePopover,
    close: closePopover,
  } = usePopover(
    {debugName: 'LengthIndicator'},
    (canEdit) => (
      <BasicPopover>
        <LengthEditorPopover
          layoutP={layoutP}
          onRequestClose={closePopover}
          shared={pending.current}
          canEdit={canEdit}
        />
      </BasicPopover>
    ),
    editor?.ready() ? undefined : projectId,
  )

  return usePrism(() => {
    const sheet = val(layoutP.sheet)
    const height = val(layoutP.rightDims.height)

    const sequence = sheet.getSequence()
    const sequenceLength = preview ?? sequence.length
    const startInUnitSpace = sequenceLength

    let startX = val(layoutP.clippedSpace.fromUnitSpace)(startInUnitSpace)
    let endX = val(layoutP.clippedSpace.width)
    let scaleX: number, translateX: number
    if (startX > endX) {
      translateX = 0
      scaleX = 0
    } else {
      if (startX < 0) {
        startX = 0
      }
      translateX = startX
      scaleX = (endX - startX) / coverWidth
    }

    return (
      <>
        {popoverNode}
        <Strip
          style={{
            height: height + 'px',
            transform: `translateX(${
              translateX === 0 ? RENDER_OUT_OF_VIEW_X : translateX
            }px)`,
          }}
          className={isDragging ? 'dragging' : ''}
        >
          <ThumbContainer>
            <Tumb
              ref={nodeRef}
              // title="Length of the sequence. Drag or click to change."
              onClick={(e) => {
                pending.current = beginSharedLengthEdit(sheet.address)
                if (editor && !pending.current) return
                togglePopover(e, node!)
              }}
              {...includeLockFrameStampAttrs('hide')}
            >
              <GoChevronLeft />
              <GoChevronRight />
            </Tumb>
            <Tooltip>
              Sequence length:{' '}
              {timelineFormatter(sheet).formatBasic(sequenceLength)}
            </Tooltip>
          </ThumbContainer>
        </Strip>
        <Cover
          title="Length"
          style={{
            height: height + 'px',
            transform: `translateX(${translateX}px) scale(${scaleX}, 1)`,
          }}
        />
      </>
    )
  }, [
    layoutP,
    nodeRef,
    isDragging,
    popoverNode,
    editor,
    togglePopover,
    preview,
  ])
}

function useDragBulge(
  node: HTMLDivElement | null,
  props: IProps,
  projectId: string,
): [isDragging: boolean, preview: number | undefined] {
  const [preview, setPreview] = React.useState<number>()
  const propsRef = useRef(props)
  propsRef.current = props

  const gestureHandlers = useMemo<Parameters<typeof useDrag>[1]>(() => {
    return {
      debugName: 'LengthIndicator/useDragBulge',
      lockCSSCursorTo: 'ew-resize',
      onReadOnlyDragStart() {
        const layout = propsRef.current.layoutP
        const sheet = val(layout.sheet)
        const edit = beginSharedLengthEdit(sheet.address)
        if (!edit) return false
        const initial = sheet.getSequence().length
        const toUnits = val(layout.scaledSpace.toUnitSpace)
        let length = initial
        return {
          onDrag(dx) {
            if (!edit.valid()) return setPreview(undefined)
            length = Math.max(0.01, initial + toUnits(dx))
            setPreview(length)
          },
          onDragEnd(moved) {
            setPreview(undefined)
            if (
              moved &&
              length !== initial &&
              sheet === val(propsRef.current.layoutP.sheet)
            )
              edit.commit(length)
          },
        }
      },
      onDragStart(event) {
        let tempTransaction: CommitOrDiscardOrRecapture | undefined

        const propsAtStartOfDrag = propsRef.current
        const sheet = val(propsRef.current.layoutP.sheet)
        const initialLength = sheet.getSequence().length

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
                stateEditors.coreByProject.historic.sheetsById.sequence.setLength(
                  {
                    ...sheet.address,
                    length: initialLength + delta,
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

  const [isDragging] = useDrag(node, {...gestureHandlers, projectId})
  useLockFrameStampPosition(isDragging, -1)

  return [isDragging, preview]
}

export default LengthIndicator
