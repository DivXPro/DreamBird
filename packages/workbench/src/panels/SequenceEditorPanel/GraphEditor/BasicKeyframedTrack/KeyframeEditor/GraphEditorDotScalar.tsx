import {captureGraphDrag} from '@dreamerbird/workbench/panels/SequenceEditorPanel/sharedGraph'
import {captureSharedSelection} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/Right/sharedSelection'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import type {CommitOrDiscardOrRecapture} from '@dreamerbird/workbench/StudioStore/StudioStore'
import useContextMenu from '@dreamerbird/workbench/uiComponents/simpleContextMenu/useContextMenu'
import useDrag from '@dreamerbird/workbench/uiComponents/useDrag'
import useRefAndState from '@dreamerbird/workbench/utils/useRefAndState'
import {val} from '@dreamerbird/dataverse'
import React, {useMemo, useRef, useState} from 'react'
import styled from 'styled-components'
import type KeyframeEditor from './KeyframeEditor'
import type {BasicKeyframe} from '@dreamerbird/core/types/public'
import {useLockFrameStampPosition} from '@dreamerbird/workbench/panels/SequenceEditorPanel/FrameStampPositionProvider'
import {includeLockFrameStampAttrs} from '@dreamerbird/workbench/panels/SequenceEditorPanel/FrameStampPositionProvider'
import {pointerEventsAutoInNormalMode} from '@dreamerbird/workbench/css'
import {
  lockedCursorCssVarName,
  useCssCursorLock,
} from '@dreamerbird/workbench/uiComponents/PointerEventsHandler'
import DopeSnap from '@dreamerbird/workbench/panels/SequenceEditorPanel/RightOverlay/DopeSnap'
import {useKeyframeInlineEditorPopover} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/Right/BasicKeyframedTrack/KeyframeEditor/useSingleKeyframeInlineEditorPopover'
import usePresence, {
  PresenceFlag,
} from '@dreamerbird/workbench/uiComponents/usePresence'
import {__private} from '@dreamerbird/core'
import {selectKeyframes} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/Right/DopeSheetSelectionView'

const {keyframeUtils} = __private

export const dotSize = 6

const Circle = styled.circle`
  fill: var(--main-color);
  stroke-width: 1px;
  vector-effect: non-scaling-stroke;

  r: 2px;
`

const HitZone = styled.circle`
  stroke-width: 6px;
  vector-effect: non-scaling-stroke;
  r: 6px;
  fill: transparent;
  ${pointerEventsAutoInNormalMode};

  &:hover + ${Circle} {
    r: 6px;
  }

  #pointer-root.normal & {
    cursor: move;
  }

  #pointer-root.draggingPositionInSequenceEditor & {
    pointer-events: auto;
    cursor: var(${lockedCursorCssVarName});
  }

  &.beingDragged {
    pointer-events: none !important;
  }
`

type IProps = Parameters<typeof KeyframeEditor>[0]

const GraphEditorDotScalar: React.FC<IProps> = (props) => {
  const [ref, node] = useRefAndState<SVGCircleElement | null>(null)

  const {index, trackData} = props
  const sortedKeyframes = keyframeUtils.getSortedKeyframesCached(
    trackData.keyframes,
  )
  const cur = sortedKeyframes[index]

  const [contextMenu] = useKeyframeContextMenu(node, props)
  const presence = usePresence(props.itemKey)

  const curValue = cur.value as number

  const cyInExtremumSpace = props.extremumSpace.fromValueSpace(curValue)
  const inlineEditorPopover = useKeyframeInlineEditorPopover(
    [
      {
        type: 'primitiveProp',
        keyframe: props.keyframe,
        pathToProp: props.pathToProp,
        propConfig: props.propConfig,
        sheetObject: props.sheetObject,
        trackId: props.trackId,
      },
    ],
    props.sheetObject.address.projectId,
  )

  const isDragging = useDragKeyframe({
    node,
    props,
    onDetectedClick: (event) => {
      if (event.shiftKey) return
      selectKeyframes(val(props.layoutP), [
        {
          objectKey: props.sheetObject.address.objectKey,
          trackId: props.trackId,
          keyframeId: props.keyframe.id,
        },
      ])
    },
  })

  return (
    <>
      <HitZone
        data-graph-keyframe={cur.id}
        ref={ref}
        onDoubleClick={(event) =>
          inlineEditorPopover.toggle(event, event.currentTarget)
        }
        style={{
          // @ts-ignore
          cx: `calc(var(--unitSpaceToScaledSpaceMultiplier) * ${cur.position} * 1px)`,
          cy: `calc((var(--graphEditorVerticalSpace) - var(--graphEditorVerticalSpace) * ${cyInExtremumSpace}) * 1px)`,
        }}
        {...includeLockFrameStampAttrs(cur.position)}
        {...DopeSnap.includePositionSnapAttrs(cur.position)}
        {...presence.attrs}
        className={isDragging ? 'beingDragged' : ''}
      />
      <Circle
        style={{
          // @ts-ignore
          cx: `calc(var(--unitSpaceToScaledSpaceMultiplier) * ${cur.position} * 1px)`,
          cy: `calc((var(--graphEditorVerticalSpace) - var(--graphEditorVerticalSpace) * ${cyInExtremumSpace}) * 1px)`,
          fill:
            presence.flag === PresenceFlag.Primary
              ? 'var(--theatre-ui-text, white)'
              : undefined,
        }}
      />
      {inlineEditorPopover.node}
      {contextMenu}
    </>
  )
}

export default GraphEditorDotScalar

function useDragKeyframe(options: {
  node: SVGCircleElement | null
  props: IProps
  onDetectedClick: (event: MouseEvent) => void
}): boolean {
  const [isDragging, setIsDragging] = useState(false)
  useLockFrameStampPosition(isDragging, options.props.keyframe.position)
  const propsRef = useRef(options.props)
  propsRef.current = options.props

  const gestureHandlers = useMemo<Parameters<typeof useDrag>[1]>(() => {
    function start(
      event: MouseEvent,
      remote: boolean,
    ):
      | import('@dreamerbird/workbench/uiComponents/useDrag').DragHandlers
      | false {
      const current = propsRef.current
      const originalFrames = keyframeUtils.getSortedKeyframesCached(
        current.trackData.keyframes,
      )
      const shared = remote
        ? captureGraphDrag(
            current,
            originalFrames.slice(
              Math.max(0, current.index - 1),
              current.index + 2,
            ),
          )
        : undefined
      if (remote && !shared) return false
      setIsDragging(true)
      const keepSpeeds = !!event.altKey

      const propsAtStartOfDrag = propsRef.current

      const toUnitSpace = val(
        propsAtStartOfDrag.layoutP.scaledSpace.toUnitSpace,
      )
      const verticalToExtremumSpace = val(
        propsAtStartOfDrag.layoutP.graphEditorVerticalSpace.toExtremumSpace,
      )
      const unlockExtremums = propsAtStartOfDrag.extremumSpace.lock()
      let tempTransaction: CommitOrDiscardOrRecapture | undefined

      return {
        onDrag(dx, dy) {
          const sortedKeyframes = keyframeUtils.getSortedKeyframesCached(
            propsAtStartOfDrag.trackData.keyframes,
          )
          const original = sortedKeyframes[propsAtStartOfDrag.index]

          const deltaPos = toUnitSpace(dx)
          const dyInVerticalSpace = -dy
          const dYInExtremumSpace = verticalToExtremumSpace(dyInVerticalSpace)

          const dYInValueSpace =
            propsAtStartOfDrag.extremumSpace.deltaToValueSpace(
              dYInExtremumSpace,
            )

          const updatedKeyframes: BasicKeyframe[] = []

          const cur: BasicKeyframe = {
            ...original,
            position: original.position + deltaPos,
            value: (original.value as number) + dYInValueSpace,
            handles: [...original.handles],
          }

          updatedKeyframes.push(cur)

          if (keepSpeeds) {
            const sortedKeyframes = keyframeUtils.getSortedKeyframesCached(
              propsAtStartOfDrag.trackData.keyframes,
            )
            const prev = sortedKeyframes[propsAtStartOfDrag.index - 1]

            if (
              prev &&
              Math.abs((original.value as number) - (prev.value as number)) > 0
            ) {
              const newPrev: BasicKeyframe = {
                ...prev,
                handles: [...prev.handles],
              }
              updatedKeyframes.push(newPrev)
              newPrev.handles[3] = preserveRightHandle(
                prev.handles[3],
                prev.value as number,
                prev.value as number,
                original.value as number,
                cur.value as number,
              )
            }

            const next = sortedKeyframes[propsAtStartOfDrag.index + 1]

            if (
              next &&
              Math.abs((original.value as number) - (next.value as number)) > 0
            ) {
              const newNext: BasicKeyframe = {
                ...next,
                handles: [...next.handles],
              }
              updatedKeyframes.push(newNext)
              newNext.handles[1] = preserveLeftHandle(
                newNext.handles[1],
                newNext.value as number,
                newNext.value as number,
                original.value as number,
                cur.value as number,
              )
            }
          }

          if (shared) {
            cur.position = val(propsAtStartOfDrag.layoutP.sheet)
              .getSequence()
              .closestGridPosition(Math.max(0, cur.position))
            shared.preview(updatedKeyframes)
            return
          }
          tempTransaction?.discard()
          tempTransaction = getWorkbench()!.tempTransaction(
            ({stateEditors}) => {
              stateEditors.coreByProject.historic.sheetsById.sequence.replaceKeyframes(
                {
                  ...propsAtStartOfDrag.sheetObject.address,
                  trackId: propsAtStartOfDrag.trackId,
                  keyframes: updatedKeyframes,
                  snappingFunction: val(
                    propsAtStartOfDrag.layoutP.sheet,
                  ).getSequence().closestGridPosition,
                },
              )
            },
          )
        },
        onDragEnd(dragHappened) {
          setIsDragging(false)
          unlockExtremums()
          if (shared) {
            void shared.end(dragHappened)
            return
          }
          if (dragHappened) {
            tempTransaction?.commit()
          } else {
            tempTransaction?.discard()
          }
        },
        onClick: options.onDetectedClick,
      }
    }
    return {
      debugName: 'GraphEditorDotScalar/useDragKeyframe',
      lockCSSCursorTo: 'move',
      cancelOnEscape: true,
      onDragStart: (event) => start(event, false),
      onReadOnlyDragStart: (event) => start(event, true),
    }
  }, [options.onDetectedClick])

  useDrag(options.node, {
    ...gestureHandlers,
    projectId: options.props.sheetObject.address.projectId,
  })
  useCssCursorLock(isDragging, 'draggingPositionInSequenceEditor', 'move')
  return isDragging
}

function useKeyframeContextMenu(node: SVGCircleElement | null, props: IProps) {
  return useContextMenu(node, {
    projectId: props.sheetObject.address.projectId,
    readOnlyItems: () => {
      const captured = captureSharedSelection(val(props.layoutP), undefined, [
        {
          objectKey: props.sheetObject.address.objectKey,
          trackId: props.trackId,
          keyframeId: props.keyframe.id,
        },
      ])
      if (captured)
        return [{type: 'normal', label: 'Delete', callback: captured.remove}]
    },
    items: () => {
      return [
        {
          type: 'normal',
          label: 'Delete',
          callback: () => {
            getWorkbench()!.transaction(({stateEditors}) => {
              stateEditors.coreByProject.historic.sheetsById.sequence.deleteKeyframes(
                {
                  ...props.sheetObject.address,
                  keyframeIds: [props.keyframe.id],
                  trackId: props.trackId,
                },
              )
            })
          },
        },
      ]
    },
  })
}

function preserveRightHandle(
  rightHandleInKeyframeDeltaSpace: number,
  originalValueOfMovedKeyframe: number,
  newValueOfMovedKeyframe: number,
  originalValueOfNeighbouringKeyframe: number,
  newValueOfNeighbouringKeyframe: number,
): number {
  const diffOfHandleYToMovingKeyframeInValueSpace =
    (originalValueOfNeighbouringKeyframe - originalValueOfMovedKeyframe) *
    rightHandleInKeyframeDeltaSpace

  const newHandleYInKeyframeDeltaSpace =
    diffOfHandleYToMovingKeyframeInValueSpace /
    (newValueOfNeighbouringKeyframe - newValueOfMovedKeyframe)

  return newHandleYInKeyframeDeltaSpace
}

function preserveLeftHandle(
  leftHandleInKeyframeDeltaSpace: number,
  originalValueOfMovedKeyframe: number,
  newValueOfMovedKeyframe: number,
  originalValueOfNeighbouringKeyframe: number,
  newValueOfNeighbouringKeyframe: number,
): number {
  const handleYInValueSpace =
    (originalValueOfMovedKeyframe - originalValueOfNeighbouringKeyframe) *
      leftHandleInKeyframeDeltaSpace +
    originalValueOfNeighbouringKeyframe

  const diffOfHandleYToMovingKeyframeInValueSpace =
    handleYInValueSpace - originalValueOfMovedKeyframe

  const newHandleYInValueSpace =
    diffOfHandleYToMovingKeyframeInValueSpace + newValueOfMovedKeyframe
  const diffOfNewHandleYToNeighbouringKeyframe =
    newHandleYInValueSpace - newValueOfNeighbouringKeyframe

  const newHandleYInKeyframeDeltaSpace =
    diffOfNewHandleYToNeighbouringKeyframe /
    (newValueOfMovedKeyframe - newValueOfNeighbouringKeyframe)

  return newHandleYInKeyframeDeltaSpace
}
